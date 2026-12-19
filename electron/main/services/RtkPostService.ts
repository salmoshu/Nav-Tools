import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { constants as fsConstants } from 'node:fs'
import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import * as readline from 'node:readline'
import type { WebContents } from 'electron'
import {
  buildRtkPostArgs,
  buildStarRtkPostConfig,
  RTK_POST_ENGINE_LABELS,
  rtkPostRequiresBase,
  validateRtkPostSettings,
  RtkPostSolutionParser,
  type RtkPostRunRequest,
  type RtkPostRunResult,
  type RtkPostProgress,
  type RtkPostSolutionSummary,
} from '../../../src/core/gnsslib/RtkPost'
import {
  buildRtkLibExConfig,
  parseRtkLibExConfig,
  rtkLibExOutputFormat,
  rtkLibExPositionMode,
  validateRtkLibExParameters,
} from '../../../src/core/gnsslib/RtkLibExConfig'
import { mergeRtkPostConfig } from '../../../src/core/gnsslib/RtkPostConfig'
import {
  intersectObservationSpans,
  RtkPostLogDecoder,
  RtkPostProgressTracker,
  type RtkPostTimeSpan,
} from '../../../src/core/gnsslib/RtkPostProgress'
import { readRinexObservationSpan } from './RinexObservationSpan'
import {
  inspectStarRtkOgConfig,
  isStarRtkProfileFormat,
  starRtkFileFormat,
  readStarRtkOgRuntimeOptions,
} from '../../../src/core/gnsslib/StarRtkOgConfig'

import { prepareStarRtkProfile } from './StarRtkProfile'
import { gnssSolverTasks } from './GnssSolverTasks'
const MAX_LOG_CHARS = 200_000

interface RtkPostJob {
  runId: string
  child: ChildProcessWithoutNullStreams
  cancelled: boolean
  publishing?: boolean
}

export class RtkPostService {
  private readonly jobs = new Map<number, RtkPostJob>()

  public constructor(private readonly spawnProcess: typeof spawn = spawn) {}

  public async readConfig(filePath: string): Promise<string> {
    if (typeof filePath !== 'string' || !filePath.trim()) throw new Error('配置文件路径为空')
    const absolute = path.resolve(filePath.trim())
    const stat = await statOrThrow(absolute, '配置文件')
    if (!stat.isFile()) throw new Error(`配置文件不是文件: ${absolute}`)
    if (stat.size > 4 * 1024 * 1024) throw new Error('配置文件超过 4 MiB，无法载入')
    return fs.readFile(absolute, 'utf8')
  }

  public async inspectConfigTarget(filePath: string, protectedPaths: string[]): Promise<boolean> {
    if (typeof filePath !== 'string' || !filePath.trim()) throw new Error('配置文件路径为空')
    if (!Array.isArray(protectedPaths) || protectedPaths.some((item) => typeof item !== 'string')) {
      throw new Error('保护文件路径无效')
    }
    const target = path.resolve(filePath.trim())
    const identity = await comparableFilePath(target)
    for (const protectedPath of protectedPaths) {
      if (protectedPath.trim() && (await comparableFilePath(protectedPath)) === identity) {
        throw new Error('配置文件不能覆盖可执行文件、观测文件、导航文件或解算结果')
      }
    }
    try {
      const stat = await fs.stat(target)
      if (!stat.isFile()) throw new Error(`配置文件目标不是普通文件: ${target}`)
      return true
    } catch (error) {
      if ((error as { code?: string }).code === 'ENOENT') return false
      throw error
    }
  }

  public async writeConfig(
    filePath: string,
    content: string,
    protectedPaths: string[],
    overwrite: boolean,
  ): Promise<void> {
    if (typeof content !== 'string' || Buffer.byteLength(content, 'utf8') > 4 * 1024 * 1024) {
      throw new Error('配置文件内容无效或超过 4 MiB')
    }
    const target = path.resolve(filePath.trim())
    const exists = await this.inspectConfigTarget(target, protectedPaths)
    if (exists && !overwrite) throw new Error('配置文件已存在，请确认覆盖后重试')
    // Write through an existing symlink without replacing the link itself.
    const destination =
      exists && (await fs.lstat(target)).isSymbolicLink() ? await fs.realpath(target) : target
    const temporary = path.join(path.dirname(destination), `.rtk-config-${randomUUID()}.tmp`)
    let temporaryCreated = false
    try {
      const handle = await fs.open(temporary, 'wx')
      temporaryCreated = true
      try {
        await handle.writeFile(content, 'utf8')
      } finally {
        await handle.close()
      }
      // Recheck protected paths after the user confirms, before touching the destination.
      const stillExists = await this.inspectConfigTarget(target, protectedPaths)
      if (
        exists &&
        (!stillExists ||
          (await comparableFilePath(target)) !== (await comparableFilePath(destination)))
      ) {
        throw new Error('配置文件目标已变化，请重新选择并确认覆盖')
      }
      if (overwrite) await fs.rename(temporary, destination)
      else await fs.copyFile(temporary, destination, fsConstants.COPYFILE_EXCL)
    } finally {
      if (temporaryCreated)
        await fs.unlink(temporary).catch((error: { code?: string }) => {
          if (error.code !== 'ENOENT') throw error
        })
    }
  }

  public async run(sender: WebContents, rawRequest: RtkPostRunRequest): Promise<RtkPostRunResult> {
    const release = gnssSolverTasks.acquire('post', sender.id, rawRequest?.runId)
    try {
      const result = await this.runTask(sender, rawRequest)
      if (!sender.isDestroyed())
        sender.send('rtkpost-finished', { runId: rawRequest.runId, result })
      return result
    } catch (error) {
      if (!sender.isDestroyed())
        sender.send('rtkpost-finished', {
          runId: rawRequest?.runId,
          result: {
            ok: false,
            cancelled: false,
            exitCode: null,
            outputPath: rawRequest?.outputPath ?? '',
            log: '',
            error: error instanceof Error ? error.message : String(error),
          },
        })
      throw error
    } finally {
      release()
    }
  }

  private async runTask(
    sender: WebContents,
    rawRequest: RtkPostRunRequest,
  ): Promise<RtkPostRunResult> {
    if (this.jobs.has(sender.id)) throw new Error('当前窗口已有 RTKPOST 任务正在运行')
    if (!rawRequest || typeof rawRequest !== 'object') throw new Error('RTKPOST 请求无效')
    if (typeof rawRequest.runId !== 'string' || !/^[\w-]{1,80}$/.test(rawRequest.runId)) {
      throw new Error('RTKPOST 任务标识无效')
    }

    const request = normalizePaths(rawRequest)
    const starRtk = request.engine === 'starrtk'
    const rtklibEx = request.engine === 'rtklib-ex'
    const engineName = RTK_POST_ENGINE_LABELS[request.engine ?? 'rnx2rtkp']
    const sourceConfigPath = starRtk
      ? request.starRtkConfigPath
      : rtklibEx
        ? request.configPath
        : ''
    const configDirectory = sourceConfigPath ? path.dirname(sourceConfigPath) : ''
    if (starRtk) {
      if (request.starRtkConfigPath && !/\.ya?ml$/i.test(request.starRtkConfigPath)) {
        throw new Error('StarRTK-OG 需要 .yaml 或 .yml 配置文件')
      }
      if (request.starRtkConfigContent === undefined && request.starRtkConfigPath) {
        request.starRtkConfigContent = await this.readConfig(request.starRtkConfigPath)
        request.starRtkUseProfileFormat ??= true
      }
      const runtime = readStarRtkOgRuntimeOptions(request.starRtkConfigContent ?? '', 'postprocess')
      const absolute = (value: string | undefined): string =>
        value ? path.resolve(configDirectory, value) : ''
      request.roverObsPath ||= absolute(runtime.rover)
      request.baseObsPath ||= absolute(runtime.base)
      request.outputPath ||= absolute(runtime.solution)
      if (!request.navPaths?.length && runtime.navigation)
        request.navPaths = [absolute(runtime.navigation)]
    }
    if (rtklibEx) {
      const configured = request.rtklibExParameters
      request.rtklibExParameters =
        configured !== undefined
          ? validateRtkLibExParameters(configured)
          : parseRtkLibExConfig(
              request.configContent ??
                (request.configPath ? await fs.readFile(request.configPath, 'utf8') : ''),
            )
      request.options = {
        ...request.options,
        mode: rtkLibExPositionMode(request.rtklibExParameters),
        outputFormat: rtkLibExOutputFormat(request.rtklibExParameters),
      }
    }
    validateRtkPostSettings(request)
    const starProfile = starRtk ? buildStarRtkPostConfig(request) : undefined
    let nativeFormat = false
    let separator: string | undefined
    if (starRtk) {
      await fs.mkdir(path.dirname(request.outputPath), { recursive: true })
      const { parameters: params, passthrough } = inspectStarRtkOgConfig(
        starProfile ?? '',
        'postprocess',
      )
      nativeFormat = passthrough.has('out-solformat')
      separator = params['out-fieldsep']
      const direction = params['pos1-soltype']
      const format = params['out-solformat']
      request.options = {
        ...request.options,
        ...(request.starRtkUseProfileFormat && isStarRtkProfileFormat(format)
          ? { outputFormat: format }
          : {}),
        solutionType: direction === 'backward' ? 1 : direction?.startsWith('combined') ? 2 : 0,
      }
    }
    const previousOutput = await this.validateFiles(request)
    let cleanup = async (): Promise<void> => undefined
    try {
      let nativeOutputPath = request.outputPath
      if (starProfile !== undefined) {
        const directory = await fs.mkdtemp(path.join(path.dirname(request.outputPath), '.starrtk-'))
        let profile: Awaited<ReturnType<typeof prepareStarRtkProfile>> | undefined
        nativeOutputPath = path.join(
          directory,
          `solution.${starRtkFileFormat(request.options.outputFormat, separator)}`,
        )
        cleanup = async () => {
          await fs.rm(nativeOutputPath, { force: true }).catch(() => undefined)
          await profile?.cleanup().catch(() => undefined)
          await fs.rmdir(directory).catch(() => undefined)
        }
        profile = await prepareStarRtkProfile(
          request.starRtkConfigPath,
          starProfile,
          path.join(directory, 'starrtk-og.yaml'),
          'postprocess',
        )
        request.configPath = profile.path
      } else {
        const effectiveConfig = await writeEffectiveRtkPostConfig(request)
        cleanup = effectiveConfig.cleanup
        request.configPath = effectiveConfig.path
      }
      const args = buildRtkPostArgs({ ...request, outputPath: nativeOutputPath })
      // The timeline already supplies both bounds; avoid scanning compressed
      // observations a second time merely to initialize the progress tracker.
      let observationSpan: RtkPostTimeSpan | undefined
      if (starRtk && rtkPostRequiresBase(request)) {
        const [rover, base] = await Promise.all([
          readRinexObservationSpan(request.roverObsPath).catch(() => undefined),
          readRinexObservationSpan(request.baseObsPath).catch(() => undefined),
        ])
        observationSpan = rover && base ? intersectObservationSpans(rover, base) : undefined
      } else if (starRtk || !request.options.startTime.trim() || !request.options.endTime.trim()) {
        observationSpan = await readRinexObservationSpan(request.roverObsPath).catch(
          () => undefined,
        )
      }
      const tracker = new RtkPostProgressTracker(observationSpan, request.options)
      const executable =
        request.executablePath || (process.platform === 'win32' ? 'rnx2rtkp.exe' : 'rnx2rtkp')
      if (sender.isDestroyed() || gnssSolverTasks.isCancelled('post', sender.id, request.runId)) {
        return {
          ok: false,
          cancelled: true,
          exitCode: null,
          outputPath: request.outputPath,
          log: '',
        }
      }

      return await new Promise<RtkPostRunResult>((resolve) => {
        const child = this.spawnProcess(executable, args, {
          cwd: configDirectory || path.dirname(nativeOutputPath),
          windowsHide: true,
          shell: false,
        })
        const job: RtkPostJob = { runId: request.runId, child, cancelled: false }
        this.jobs.set(sender.id, job)
        const onDestroyed = (): void => {
          this.cancel(sender.id, request.runId)
        }
        sender.once('destroyed', onDestroyed)

        let log = ''
        let settled = false
        const decoder = new RtkPostLogDecoder()
        const diagnostics: string[] = []
        const warnings: string[] = []
        let lastProgressAt = 0
        let lastPercentage: number | null | undefined
        let latestProgress: RtkPostProgress | undefined
        const sendProgress = (progress: RtkPostProgress): void => {
          if (!sender.isDestroyed()) {
            sender.send('rtkpost-progress', { runId: request.runId, ...progress })
          }
        }
        sendProgress({ phase: 'preparing', percentage: 0 })
        const appendLog = (chunk: string): void => {
          if (!chunk) return
          log = (log + chunk).slice(-MAX_LOG_CHARS)
          if (!sender.isDestroyed()) {
            sender.send('rtkpost-log', { runId: request.runId, chunk })
          }
        }
        const processLines = (lines: string[]): void => {
          if (!lines.length) return
          const logLines: string[] = []
          for (const line of lines) {
            if (/\b(?:error|fatal)\s*:/i.test(line) || (starRtk && /^StarRTK-OG:/.test(line))) {
              // These optional correction files can be absent while a valid solution is produced.
              const optional =
                /^error\s*:\s*(?:no erp data|no sat ant pcv|no rec ant pcv|no geoid data)\b/i.test(
                  line,
                )
              const messages = optional ? warnings : diagnostics
              if (!messages.includes(line)) {
                messages.push(line.slice(0, 2048))
                if (messages.length > 20) messages.shift()
              }
            }
            const progress = tracker.update(line)
            if (progress) latestProgress = progress
            else logLines.push(line)
            if (
              progress &&
              (progress.percentage !== lastPercentage || Date.now() - lastProgressAt >= 200)
            ) {
              sendProgress(progress)
              lastProgressAt = Date.now()
              lastPercentage = progress.percentage
            }
          }
          if (logLines.length) appendLog(`${logLines.join('\n')}\n`)
        }
        const finish = async (code: number | null, spawnError?: Error): Promise<void> => {
          if (settled) return
          settled = true
          processLines(decoder.flush())
          if (latestProgress) sendProgress(latestProgress)
          let cancelled = job.cancelled
          let solution: RtkPostSolutionSummary | undefined
          let error = spawnError ? `无法启动 ${engineName}: ${spawnError.message}` : undefined
          if (!cancelled && !error && diagnostics.length) {
            error = diagnostics.join('\n')
          }
          if (code === 0 && !cancelled && !error) {
            sendProgress({ ...latestProgress, phase: 'validating', percentage: 99 })
            try {
              solution = await inspectSolution(
                nativeOutputPath,
                request,
                starRtk ? undefined : previousOutput,
                engineName,
                nativeFormat,
              )
              if (starRtk && !job.cancelled) {
                job.publishing = true
                await fs.rename(nativeOutputPath, request.outputPath)
              }
            } catch (inspectError) {
              solution = undefined
              error = inspectError instanceof Error ? inspectError.message : String(inspectError)
              if (warnings.length) error += `\n${warnings.join('\n')}`
            }
          } else if (!cancelled && !error) {
            error = `${engineName} 执行失败（退出码 ${code ?? '未知'}）`
          }
          cancelled = job.cancelled
          if (cancelled) {
            solution = undefined
            error = undefined
          }
          if (error && !cancelled) appendLog(`\n${error}\n`)
          this.jobs.delete(sender.id)
          sender.removeListener('destroyed', onDestroyed)
          resolve({
            ok: code === 0 && !cancelled && !error && Boolean(solution),
            cancelled,
            exitCode: code,
            outputPath: request.outputPath,
            log: log.slice(-MAX_LOG_CHARS),
            error,
            solution,
            progress: latestProgress,
            warnings: warnings.length ? warnings : undefined,
          })
        }

        child.stdout.setEncoding('utf8')
        child.stderr.setEncoding('utf8')
        child.stdout.on('data', (chunk: string) => processLines(decoder.push('stdout', chunk)))
        child.stderr.on('data', (chunk: string) => processLines(decoder.push('stderr', chunk)))
        child.on('error', (error) => {
          void finish(null, error)
        })
        child.on('close', (code) => {
          void finish(code)
        })
      })
    } finally {
      await cleanup()
    }
  }

  public cancel(senderId: number, runId: string): boolean {
    const job = this.jobs.get(senderId)
    if (job?.runId === runId && job.publishing) return false
    const pending = gnssSolverTasks.cancel('post', senderId, runId)
    if (!job || job.runId !== runId) return Boolean(pending)
    job.cancelled = true
    job.child.kill()
    return true
  }

  private async validateFiles(
    request: RtkPostRunRequest,
  ): Promise<import('node:fs').Stats | undefined> {
    const starRtk = request.engine === 'starrtk'
    const engineName = RTK_POST_ENGINE_LABELS[request.engine ?? 'rnx2rtkp']
    if (request.executablePath)
      await requireFile(request.executablePath, `${engineName} 可执行文件`)
    const relative = rtkPostRequiresBase(request)
    const inputs = [
      request.roverObsPath,
      ...(relative ? [request.baseObsPath] : []),
      ...request.navPaths.filter((item) => item),
    ].filter((input) => !starRtk || input)
    for (const input of inputs) await requireFile(input, '输入文件')
    const configPath = starRtk ? '' : request.configPath
    const protectedConfigPath = starRtk ? request.starRtkConfigPath || '' : configPath
    if (configPath) await requireFile(configPath, '配置文件')

    const protectedPaths = new Set(
      [...inputs, protectedConfigPath, request.executablePath].filter(Boolean).map(comparablePath),
    )
    if (protectedPaths.has(comparablePath(request.outputPath))) {
      throw new Error(`输出文件不能覆盖输入文件、配置文件或 ${engineName} 可执行文件`)
    }
    const outputDirectory = path.dirname(request.outputPath)
    const directoryStat = await statOrThrow(outputDirectory, '输出目录')
    if (!directoryStat.isDirectory()) throw new Error(`输出目录无效: ${outputDirectory}`)
    try {
      const outputStat = await fs.stat(request.outputPath)
      if (!outputStat.isFile()) throw new Error(`输出路径不是文件: ${request.outputPath}`)
      return outputStat
    } catch (error) {
      if ((error as { code?: string }).code !== 'ENOENT') throw error
    }
  }
}

async function inspectSolution(
  outputPath: string,
  request: RtkPostRunRequest,
  previousOutput: import('node:fs').Stats | undefined,
  engineName: string,
  nativeFormat: boolean,
): Promise<RtkPostSolutionSummary> {
  const stat = await statOrThrow(outputPath, `${engineName} 输出文件`)
  if (!stat.isFile()) throw new Error(`${engineName} 未生成解决方案文件`)
  if (
    previousOutput &&
    stat.mtimeMs === previousOutput.mtimeMs &&
    stat.ctimeMs === previousOutput.ctimeMs &&
    stat.size === previousOutput.size &&
    stat.ino === previousOutput.ino
  ) {
    throw new Error('rnx2rtkp 未更新输出文件；现有文件是此前的结果。请检查输入数据与处理选项。')
  }
  const parser = new RtkPostSolutionParser(request.options.outputFormat, request.options.timeFormat)
  if (nativeFormat && stat.size > 0) {
    // The engine succeeded with an explicit, newer output codec. It may be binary.
    return { ...parser.finish(stat.size), format: 'native' }
  }
  const expectedNmea =
    request.engine === 'starrtk' && !request.starRtkUseProfileFormat
      ? request.options.outputFormat === 'nmea'
      : undefined
  const input = createReadStream(outputPath, { encoding: 'utf8' })
  const lines = readline.createInterface({ input, crlfDelay: Infinity })
  try {
    for await (const line of lines) {
      if (expectedNmea !== undefined && expectedNmea !== line.trimStart().startsWith('$')) continue
      parser.addLine(line)
    }
  } finally {
    lines.close()
    input.destroy()
  }
  const solution = parser.finish(stat.size)
  if (solution.epochs === 0) {
    if (expectedNmea) {
      throw new Error(
        'StarRTK 未生成可读取的 NMEA 历元，请使用支持 .nmea 输出的 StarRTK 并检查观测数据。',
      )
    }
    throw new Error('输出文件中没有可识别的定位历元，请检查导航文件、观测时间范围与处理选项。')
  }
  return solution
}

async function writeEffectiveRtkPostConfig(
  request: RtkPostRunRequest,
): Promise<{ path: string; cleanup: () => Promise<void> }> {
  const content =
    request.engine === 'rtklib-ex'
      ? buildRtkLibExConfig(request.rtklibExParameters ?? {})
      : mergeRtkPostConfig(
          request.configContent ??
            (request.configPath ? await fs.readFile(request.configPath, 'utf8') : ''),
          request.options,
        )
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nav-tools-rtkpost-'))
  const configPath = path.join(directory, 'effective.conf')
  try {
    await fs.writeFile(configPath, content, 'utf8')
  } catch (error) {
    await fs.rm(directory, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
  return {
    path: configPath,
    cleanup: async () => {
      await fs.rm(directory, { recursive: true, force: true }).catch(() => undefined)
    },
  }
}

function normalizePaths(request: RtkPostRunRequest): RtkPostRunRequest {
  const absolute = (value: string): string => path.resolve(value.trim())
  const outputPath = request.outputPath?.trim() ? absolute(request.outputPath) : ''
  const starRtkConfigPath = request.starRtkConfigPath?.trim()
    ? absolute(request.starRtkConfigPath)
    : ''
  return {
    ...request,
    starRtkConfigPath,
    executablePath: request.executablePath?.trim() ? absolute(request.executablePath) : '',
    roverObsPath: request.roverObsPath?.trim() ? absolute(request.roverObsPath) : '',
    baseObsPath: request.baseObsPath?.trim() ? absolute(request.baseObsPath) : '',
    navPaths: Array.isArray(request.navPaths)
      ? request.navPaths.filter((item) => typeof item === 'string' && item.trim()).map(absolute)
      : request.navPaths,
    configPath: request.configPath?.trim() ? absolute(request.configPath) : '',
    outputPath,
  }
}

async function requireFile(filePath: string, label: string): Promise<void> {
  const stat = await statOrThrow(filePath, label)
  if (!stat.isFile()) throw new Error(`${label}不是文件: ${filePath}`)
}

async function statOrThrow(filePath: string, label: string): Promise<import('node:fs').Stats> {
  try {
    return await fs.stat(filePath)
  } catch {
    throw new Error(`${label}不存在或不可读: ${filePath}`)
  }
}

function comparablePath(filePath: string): string {
  const resolved = path.resolve(filePath)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

async function comparableFilePath(filePath: string): Promise<string> {
  const absolute = path.resolve(filePath.trim())
  let resolved = absolute
  try {
    resolved = await fs.realpath(absolute)
  } catch (error) {
    if ((error as { code?: string }).code !== 'ENOENT') throw error
    try {
      resolved = path.join(await fs.realpath(path.dirname(absolute)), path.basename(absolute))
    } catch (parentError) {
      if ((parentError as { code?: string }).code !== 'ENOENT') throw parentError
    }
  }
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}
