import { open, stat } from 'node:fs/promises'
import path from 'node:path'

export const MAX_READ_BYTES = 1024 * 1024

export function localFile(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0'))
    throw new Error('文件路径无效')
  return path.resolve(value)
}

export async function binaryFileInfo(rawPath: unknown) {
  const info = await stat(localFile(rawPath))
  if (!info.isFile()) throw new Error('请选择普通文件')
  return { size: info.size, lastModified: info.mtimeMs }
}

/** A fair, bounded queue shared by all windows. No native handle remains open across IPC calls. */
export class BinaryFileReader {
  private active = 0
  private waiting: Array<() => void> = []
  constructor(
    private readonly parallel = 2,
    private readonly maxWaiting = 32,
  ) {}
  async read(
    rawPath: unknown,
    offset: unknown,
    length: unknown,
    expectedModified?: unknown,
  ): Promise<ArrayBuffer> {
    const filePath = localFile(rawPath)
    if (
      typeof offset !== 'number' ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      typeof length !== 'number' ||
      !Number.isInteger(length) ||
      length < 1 ||
      length > MAX_READ_BYTES ||
      !Number.isSafeInteger(offset + length)
    )
      throw new RangeError('文件读取范围无效')
    if (this.active >= this.parallel) {
      if (this.waiting.length >= this.maxWaiting) throw new Error('文件读取任务过多')
      await new Promise<void>((resolve) => this.waiting.push(resolve))
    } else this.active++
    try {
      const file = await open(filePath, 'r')
      try {
        const info = await file.stat()
        if (!info.isFile()) throw new Error('请选择普通文件')
        if (expectedModified !== undefined && expectedModified !== info.mtimeMs)
          throw new Error('文件已变更，请重新打开')
        const bytes = new Uint8Array(Math.max(0, Math.min(length, info.size - offset)))
        let done = 0
        while (done < bytes.length) {
          const { bytesRead } = await file.read(bytes, done, bytes.length - done, offset + done)
          if (!bytesRead) throw new Error('文件在读取时被截断')
          done += bytesRead
        }
        return bytes.buffer
      } finally {
        await file.close()
      }
    } finally {
      const next = this.waiting.shift()
      if (next) next()
      else this.active--
    }
  }
}
