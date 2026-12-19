import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createReadStream, watchFile, unwatchFile } from 'node:fs'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import type { WebContents } from 'electron'
import {
  buildRtkNaviConfig,
  buildStarRtkRtcmArgs,
  parseRtkNaviSolutionRecord,
  starRtkInputStreams,
  starRtkRealtimeRequiresBase,
  starRtkRealtimeOutputs,
  type RtkNaviRunState,
  type RtkNaviSolution,
  type RtkNaviStartRequest,
  type RtkNaviStatus,
} from '../../../src/core/gnsslib/RtkNavi'
import {
  inspectStarRtkOgConfig,
  type StarRtkSolutionFormat,
} from '../../../src/core/gnsslib/StarRtkOgConfig'
import { RtkSolutionParser } from '../../../src/core/gnsslib/RtkSolution'
import { parseNmeaHeading } from '../../../src/core/data/NmeaHeading'
import { gnssSolverTasks } from './GnssSolverTasks'
import { prepareStarRtkProfile } from './StarRtkProfile'

interface RtkNaviJob {
  runId: string
  child: ChildProcessWithoutNullStreams
  runDirectory: string
  cleanupProfile?: () => Promise<void>
  outputPath: string
  solutionFormat: StarRtkSolutionFormat
  state: RtkNaviRunState
  finished: boolean
  stopping: boolean
  epochs: number
  qualityCounts: Record<number, number>
  latestSolution?: RtkNaviSolution
  unwatch?: () => void
  killTimer?: ReturnType<typeof setTimeout>
  stopPromise?: Promise<RtkNaviStatus>
  resolveStop?: (status: RtkNaviStatus) => void
  release: () => void
  previousOutput?: import('node:fs').Stats
  drain?: () => Promise<void>
}

export class RtkNaviService {
  private readonly jobs = new Map<number, RtkNaviJob>()

  public constructor(
    private readonly workspace: string,
    private readonly spawnProcess: typeof spawn = spawn,
  ) {}

  public async start(sender: WebContents, rawRequest: RtkNaviStartRequest): Promise<RtkNaviStatus> {
    const release = gnssSolverTasks.acquire('realtime', sender.id, rawRequest?.runId)
    try {
      const status = await this.startTask(sender, rawRequest, release)
      if (status.state === 'stopped') release()
      return status
    } catch (error) {
      release()
      throw error
    }
  }

  private async startTask(
    sender: WebContents,
    rawRequest: RtkNaviStartRequest,
    release: () => void,
  ): Promise<RtkNaviStatus> {
    if (this.jobs.has(sender.id)) throw new Error('当前窗口已有 RTKNAVI 任务正在运行')
    if (!rawRequest || typeof rawRequest !== 'object') throw new Error('RTKNAVI 请求无效')
    if (typeof rawRequest.runId !== 'string' || !/^[\w-]{1,80}$/.test(rawRequest.runId)) {
      throw new Error('RTKNAVI 任务标识无效')
    }
    const starRtk = rawRequest.engine === 'starrtk'
    const inputs = starRtk ? starRtkInputStreams(rawRequest) : rawRequest.inputs
    if (!starRtk && (!Array.isArray(inputs) || inputs.length !== 3)) {
      throw new Error('RTKNAVI 必须配置三路输入')
    }

    const request = this.normalizePaths({ ...rawRequest, inputs })
    let nativeOutput = false
    if (starRtk) {
      if (request.starRtkConfigPath && !/\.ya?ml$/i.test(request.starRtkConfigPath)) {
        throw new Error('StarRTK-OG 需要 .yaml 或 .yml 配置文件')
      }
      if (request.starRtkConfigContent === undefined && request.starRtkConfigPath) {
        request.starRtkConfigContent = await fs.readFile(request.starRtkConfigPath, 'utf8')
      }
      if (!starRtkRealtimeRequiresBase(request)) request.inputs = request.inputs.slice(0, 1)
      const { runtime, parameters } = inspectStarRtkOgConfig(
        request.starRtkConfigContent ?? '',
        'realtime',
      )
      // The rtcm CLI appends -o to the YAML streams and rejects duplicate targets.
      for (const file of starRtkRealtimeOutputs(runtime, request.starRtkConfigPath, {
        ...parameters,
        ...request.starRtkParameters,
      })) {
        const output = path.resolve(file.path)
        if (request.outputPath && comparablePath(request.outputPath) !== comparablePath(output))
          continue
        request.outputPath = output
        request.starRtkSolutionFormat = file.format
        nativeOutput = true
        break
      }
    }
    const engineName = starRtk ? 'StarRTK-OG' : 'rtkrcv'
    const solutionFormat = starRtk ? (request.starRtkSolutionFormat ?? 'pos') : 'pos'
    const outputPath =
      request.outputPath ||
      path.join(this.workspace, 'results', `${request.runId}.${solutionFormat}`)
    if (!request.outputPath) await fs.mkdir(path.dirname(outputPath), { recursive: true })
    await this.validateFiles(request, outputPath)
    const cancelled = () =>
      sender.isDestroyed() || gnssSolverTasks.isCancelled('realtime', sender.id, request.runId)
    if (cancelled()) return { runId: request.runId, state: 'stopped', outputPath }
    await fs.mkdir(this.workspace, { recursive: true })
    const runDirectory = await fs.mkdtemp(path.join(this.workspace, 'run-'))
    let configPath = path.join(runDirectory, starRtk ? 'starrtk-og.yaml' : 'rtkrcv.conf')
    let cleanupProfile: (() => Promise<void>) | undefined

    try {
      const baseConfig =
        !starRtk && request.options.baseConfigPath
          ? await fs.readFile(request.options.baseConfigPath, 'utf8')
          : ''
      const generatedConfig = buildRtkNaviConfig(request, outputPath, baseConfig)
      if (starRtk) {
        const profile = await prepareStarRtkProfile(
          request.starRtkConfigPath,
          generatedConfig,
          configPath,
          'realtime',
        )
        configPath = profile.path
        cleanupProfile = profile.cleanup
      } else {
        await fs.writeFile(
          configPath,
          `${baseConfig.trimEnd()}${baseConfig ? '\n' : ''}${generatedConfig}`,
          'utf8',
        )
      }
      const previousOutput = await fs.stat(outputPath).catch((error: { code?: string }) => {
        if (error.code !== 'ENOENT') throw error
        return undefined
      })
      if (cancelled()) {
        await cleanupProfile?.()
        await fs.rm(runDirectory, { recursive: true, force: true })
        return { runId: request.runId, state: 'stopped', outputPath }
      }
      const executable =
        request.executablePath || (process.platform === 'win32' ? 'rtkrcv.exe' : 'rtkrcv')
      const args = starRtk
        ? buildStarRtkRtcmArgs(request, configPath, nativeOutput ? '' : outputPath)
        : ['-nc', '-o', configPath]
      const child = this.spawnProcess(executable, args, {
        cwd:
          starRtk && request.starRtkConfigPath
            ? path.dirname(request.starRtkConfigPath)
            : runDirectory,
        windowsHide: true,
        shell: false,
      })
      const job: RtkNaviJob = {
        runId: request.runId,
        child,
        runDirectory,
        cleanupProfile,
        outputPath,
        solutionFormat,
        state: 'running',
        finished: false,
        stopping: false,
        epochs: 0,
        qualityCounts: {},
        release,
        previousOutput,
      }
      this.jobs.set(sender.id, job)
      const onDestroyed = (): void => {
        void this.stop(sender.id, request.runId)
      }
      sender.once('destroyed', onDestroyed)
      const removeDestroyedListener = (): void => {
        sender.removeListener('destroyed', onDestroyed)
      }

      const appendLog = (chunk: string): void => {
        if (!chunk || sender.isDestroyed()) return
        sender.send('rtknavi-log', { runId: request.runId, chunk })
      }
      child.stdout.setEncoding('utf8')
      child.stderr.setEncoding('utf8')
      child.stdout.on('data', appendLog)
      let nativeError = ''
      child.stderr.on('data', (chunk: string) => {
        if (starRtk) nativeError = (nativeError + chunk).slice(-4096)
        appendLog(chunk)
      })
      child.stdin.on('error', () => undefined)
      child.on('error', (error) => {
        appendLog(`\n无法启动 ${engineName}: ${error.message}\n`)
        void finish(
          sender,
          job,
          removeDestroyedListener,
          () => this.jobs.delete(sender.id),
          error.message,
        )
      })
      child.on('close', (code) => {
        const error =
          job.stopping || code === 0
            ? undefined
            : nativeError.trim() || `${engineName} 已退出（退出码 ${code ?? '未知'}）`
        void finish(sender, job, removeDestroyedListener, () => this.jobs.delete(sender.id), error)
      })
      watchSolution(sender, job, appendLog)
      const status = statusOf(job)
      if (!sender.isDestroyed()) sender.send('rtknavi-status', status)
      return status
    } catch (error) {
      this.jobs.delete(sender.id)
      await cleanupProfile?.().catch(() => undefined)
      await fs.rm(runDirectory, { recursive: true, force: true }).catch(() => undefined)
      throw error
    }
  }

  public async stop(senderId: number, runId?: string): Promise<RtkNaviStatus> {
    const pending = gnssSolverTasks.cancel('realtime', senderId, runId)
    const job = this.jobs.get(senderId)
    if (!job || (runId && job.runId !== runId)) {
      if (pending) {
        await pending
        return { runId: runId ?? '', state: 'stopped', outputPath: '' }
      }
      return idleStatus()
    }
    if (job.stopPromise) return job.stopPromise
    job.stopping = true
    job.state = 'stopping'
    job.stopPromise = new Promise<RtkNaviStatus>((resolve) => {
      job.resolveStop = resolve
      job.killTimer = setTimeout(() => {
        if (!job.finished) job.child.kill('SIGKILL')
      }, 1500)
      job.killTimer.unref()
      job.child.kill()
    })
    return job.stopPromise
  }

  public status(senderId: number): RtkNaviStatus {
    const job = this.jobs.get(senderId)
    return job ? statusOf(job) : idleStatus()
  }

  private normalizePaths(request: RtkNaviStartRequest): RtkNaviStartRequest {
    const outputPath = request.outputPath?.trim() ? path.resolve(request.outputPath.trim()) : ''
    const starRtkConfigPath = request.starRtkConfigPath?.trim()
      ? path.resolve(request.starRtkConfigPath.trim())
      : ''
    return {
      ...request,
      executablePath: request.executablePath?.trim()
        ? path.resolve(request.executablePath.trim())
        : '',
      outputPath,
      starRtkConfigPath,
      inputs: request.inputs.map((stream) => ({
        ...stream,
        path:
          stream.type === 'file' && stream.path.trim()
            ? path.resolve(stream.path.trim())
            : stream.path,
      })),
      options: {
        ...request.options,
        baseConfigPath: request.options.baseConfigPath?.trim()
          ? path.resolve(request.options.baseConfigPath.trim())
          : '',
      },
    }
  }

  private async validateFiles(request: RtkNaviStartRequest, outputPath: string): Promise<void> {
    const starRtk = request.engine === 'starrtk'
    const engineName = starRtk ? 'StarRTK-OG' : 'rtkrcv'
    if (request.executablePath)
      await requireFile(request.executablePath, `${engineName} 可执行文件`)
    const protectedPaths: string[] = []
    for (const stream of request.inputs) {
      if (stream.enabled && stream.type === 'file' && (!starRtk || stream.path.trim())) {
        await requireFile(stream.path, '输入文件')
        protectedPaths.push(stream.path)
      }
    }
    if (!starRtk && request.options.baseConfigPath) {
      await requireFile(request.options.baseConfigPath, '处理配置文件')
      protectedPaths.push(request.options.baseConfigPath)
    }
    if (request.executablePath) protectedPaths.push(request.executablePath)
    if (starRtk && request.starRtkConfigPath) protectedPaths.push(request.starRtkConfigPath)
    if (protectedPaths.some((item) => comparablePath(item) === comparablePath(outputPath))) {
      throw new Error(`解决方案输出不能覆盖输入文件、处理配置或 ${engineName} 可执行文件`)
    }
    const directory = path.dirname(outputPath)
    const stat = await statOrThrow(directory, '输出目录')
    if (!stat.isDirectory()) throw new Error(`输出目录无效: ${directory}`)
    try {
      const outputStat = await fs.stat(outputPath)
      if (!outputStat.isFile()) throw new Error(`输出路径不是文件: ${outputPath}`)
    } catch (error) {
      if ((error as { code?: string }).code !== 'ENOENT') throw error
    }
  }
}

async function finish(
  sender: WebContents,
  job: RtkNaviJob,
  removeDestroyedListener: () => void,
  onFinished: () => void,
  error?: string,
): Promise<void> {
  if (job.finished) return
  job.finished = true
  if (job.killTimer) clearTimeout(job.killTimer)
  job.unwatch?.()
  await job.drain?.().catch(() => undefined)
  await job.cleanupProfile?.().catch(() => undefined)
  removeDestroyedListener()
  onFinished()
  job.release()
  job.state = error ? 'error' : 'stopped'
  const status = statusOf(job, error)
  if (!sender.isDestroyed()) sender.send('rtknavi-status', status)
  await fs.rm(job.runDirectory, { recursive: true, force: true }).catch(() => undefined)
  job.resolveStop?.(status)
}

function watchSolution(
  sender: WebContents,
  job: RtkNaviJob,
  appendLog: (chunk: string) => void,
): void {
  let offset = 0
  let remainder = ''
  let nmeaBlock: string[] = []
  let acceptHeading = false
  const coordinates = new RtkSolutionParser()
  let pending = Promise.resolve()
  const readAvailable = async (final = false): Promise<void> => {
    if (job.finished && !final) return
    try {
      const stat = await fs.stat(job.outputPath)
      if (job.previousOutput) {
        const old = job.previousOutput
        if (
          stat.size === old.size &&
          stat.mtimeMs === old.mtimeMs &&
          stat.ctimeMs === old.ctimeMs &&
          stat.ino === old.ino
        )
          return
        job.previousOutput = undefined
      }
      if (stat.size < offset) {
        offset = 0
        remainder = ''
        nmeaBlock = []
        acceptHeading = false
        coordinates.reset()
      }
      if (stat.size === offset && !(final && remainder)) return
      const text = stat.size > offset ? await readRange(job.outputPath, offset, stat.size) : ''
      offset = stat.size
      const parts = (remainder + text).split(/\r\n|\n|\r/)
      remainder = parts.pop() ?? ''
      if (final && remainder.trim()) {
        parts.push(remainder)
        remainder = ''
      }
      let latest: RtkNaviSolution | null | undefined
      let records: string[] = []
      let continuationTime: string | undefined
      const publish = (): void => {
        if (!records.length || latest === undefined || sender.isDestroyed()) return
        sender.send('rtknavi-solution', {
          runId: job.runId,
          epochs: job.epochs,
          qualityCounts: { ...job.qualityCounts },
          solution: latest,
          records,
          ...(continuationTime ? { continuationTime } : {}),
        })
        records = []
        continuationTime = undefined
      }
      for (const line of parts) {
        let record = line
        if (job.solutionFormat === 'nmea') {
          if (!line.startsWith('$')) continue
          const sentence = line.slice(3, 6)
          // Don't delay a GGA fix while waiting for optional, untimed HDT/THS.
          // If the fix was already sent, update it without counting it twice.
          if (acceptHeading && (sentence === 'HDT' || sentence === 'THS')) {
            if (!parseNmeaHeading(line) || !job.latestSolution) continue
            latest = job.latestSolution
            if (records.length) records[records.length - 1] += '\n' + line
            else {
              continuationTime = latest.time
              records.push(line)
            }
            continue
          }
          if (sentence === 'RMC') {
            acceptHeading = false
            nmeaBlock = [line]
          } else if (nmeaBlock.length) nmeaBlock.push(line)
          if (sentence !== 'GGA') continue
          acceptHeading = false
          record = nmeaBlock.join('\n')
          nmeaBlock = []
        }
        const solution = parseRtkNaviSolutionRecord(record, coordinates)
        const quality = solution?.quality ?? coordinates.lastGap?.quality
        if (quality === undefined) continue
        acceptHeading = job.solutionFormat === 'nmea'
        latest = solution
        job.latestSolution = solution ?? undefined
        job.epochs++
        job.qualityCounts[quality] = (job.qualityCounts[quality] ?? 0) + 1
        records.push(record)
        if (records.length >= 256) publish()
      }
      publish()
    } catch (error) {
      if ((error as { code?: string }).code === 'ENOENT') return
      if (!job.finished) {
        appendLog(`\n解决方案读取失败: ${error instanceof Error ? error.message : String(error)}\n`)
      }
    }
  }
  const read = (): void => {
    pending = pending.then(() => readAvailable())
  }
  watchFile(job.outputPath, { interval: 400 }, read)
  job.unwatch = () => unwatchFile(job.outputPath, read)
  job.drain = () => pending.then(() => readAvailable(true))
  read()
}

async function readRange(filePath: string, start: number, end: number): Promise<string> {
  const chunks: Buffer[] = []
  const input = createReadStream(filePath, { start, end: end - 1 })
  try {
    for await (const chunk of input) chunks.push(Buffer.from(chunk))
  } finally {
    input.destroy()
  }
  return Buffer.concat(chunks).toString('utf8')
}

function statusOf(job: RtkNaviJob, error?: string): RtkNaviStatus {
  return {
    runId: job.runId,
    state: job.state,
    outputPath: job.outputPath,
    solutionFormat: job.solutionFormat,
    pid: job.child.pid,
    error,
  }
}

function idleStatus(): RtkNaviStatus {
  return { runId: '', state: 'idle', outputPath: '' }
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
