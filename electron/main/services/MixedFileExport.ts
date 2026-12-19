import path from 'node:path'
import { lstat, open, stat, unlink, type FileHandle } from 'node:fs/promises'
import { scanMixedFile, protocolBlock, type MixedProtocol } from '../../../src/core/data/MixedGnss'
import { BinaryFileReader, localFile } from './BinaryFileReader'

export interface MixedExportRequest {
  file: string
  kind: MixedProtocol
  size: number
  lastModified: number
  expectedBytes: number
}
interface ActiveExport {
  cancelled: boolean
  writing?: Promise<number>
}
type Picker = (suggestion: string) => Promise<string | undefined>

function validate(request: MixedExportRequest) {
  if (
    !request ||
    !['nmea', 'rtcm3'].includes(request.kind) ||
    !Number.isSafeInteger(request.size) ||
    request.size <= 0 ||
    !Number.isFinite(request.lastModified) ||
    !Number.isSafeInteger(request.expectedBytes) ||
    request.expectedBytes <= 0 ||
    request.expectedBytes > request.size
  )
    throw new Error('无效的混合文件导出参数')
  return localFile(request.file)
}

async function suggest(source: string, kind: MixedProtocol) {
  const { dir, name } = path.parse(source)
  const parsed =
    path.basename(dir).toLowerCase() === 'raw' ? path.join(path.dirname(dir), 'parsed') : dir
  const folder =
    parsed !== dir && (await stat(parsed).catch(() => null))?.isDirectory() ? parsed : dir
  return path.join(folder, name + '.' + kind)
}

async function writePart(output: FileHandle, bytes: Uint8Array, position: number) {
  let offset = 0
  while (offset < bytes.length) {
    const { bytesWritten } = await output.write(
      bytes,
      offset,
      bytes.length - offset,
      position + offset,
    )
    if (!bytesWritten) throw new Error('写入失败，请检查磁盘空间')
    offset += bytesWritten
  }
}

/** The save dialog chooses the destination. Each owner can have at most one outstanding export. */
export class MixedFileExport {
  private readonly active = new Map<number, ActiveExport>()
  private quitting = false
  constructor(private readonly reader = new BinaryFileReader()) {}

  async save(owner: number, request: MixedExportRequest, choose: Picker) {
    const source = validate(request)
    if (this.quitting || this.active.has(owner)) throw new Error('当前窗口无法启动新的导出')
    const job: ActiveExport = { cancelled: false }
    this.active.set(owner, job)
    try {
      const suggestion = await suggest(source, request.kind)
      if (job.cancelled) return
      const destination = await choose(suggestion)
      if (!destination || job.cancelled) return
      job.writing = this.write(source, localFile(destination), request, job)
      const bytes = await job.writing
      return { path: destination, bytes }
    } catch (error) {
      if (!job.cancelled) throw error
    } finally {
      this.active.delete(owner)
    }
  }

  cancel(owner: number) {
    const job = this.active.get(owner)
    if (job) job.cancelled = true
  }

  async shutdown() {
    this.quitting = true
    const jobs = Array.from(this.active.values())
    for (const job of jobs) job.cancelled = true
    await Promise.allSettled(jobs.map((job) => job.writing))
  }

  private async write(
    source: string,
    destination: string,
    request: MixedExportRequest,
    job: ActiveExport,
  ) {
    const initial = await stat(source)
    const modified = initial.mtimeMs
    // Web File.lastModified reports whole milliseconds, native dialogs retain the fraction.
    if (
      !initial.isFile() ||
      initial.size !== request.size ||
      (modified !== request.lastModified && Math.trunc(modified) !== request.lastModified)
    )
      throw new Error('源文件已变化，请重新导入')
    if (job.cancelled) throw new Error('已取消导出')
    const output = await open(destination, 'wx').catch((error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'EEXIST')
        throw new Error('目标文件已存在，请选择新文件名')
      throw error
    })
    let bytes = 0
    let created: Awaited<ReturnType<typeof output.stat>> | undefined
    try {
      created = await output.stat()
      const summary = await scanMixedFile(
        {
          size: initial.size,
          lastModified: modified,
          read: (offset, length) =>
            this.reader.read(source, offset, Math.min(length, 256 * 1024), modified),
        },
        async (frames) => {
          if (job.cancelled) throw new Error('已取消导出')
          const part = protocolBlock(frames, request.kind)
          if (bytes + part.byteLength > request.expectedBytes)
            throw new Error('导出长度与原始记录不一致')
          await writePart(output, part, bytes)
          bytes += part.byteLength
        },
        () => !job.cancelled,
      )
      const final = await stat(source)
      if (
        final.mtimeMs !== modified ||
        final.size !== initial.size ||
        final.ino !== initial.ino ||
        summary.totalBytes !== initial.size ||
        bytes !== request.expectedBytes
      )
        throw new Error('源文件已变化，请重新导入')
      await output.sync()
      await output.close()
      if (job.cancelled) throw new Error('已取消导出')
      return bytes
    } catch (error) {
      await output.close().catch(() => undefined)
      const entry = await lstat(destination).catch(() => undefined)
      // Only discard the incomplete file we created. Never unlink a replacement at the same path.
      if (created && entry?.isFile() && entry.ino === created.ino && entry.dev === created.dev)
        await unlink(destination).catch(() => undefined)
      throw error
    }
  }
}
