import { openBinarySource } from './BinarySource'
import type { IpcTransport } from '../platform/IpcTransport'

interface TextFileStreamChunk {
  data: string
  processedBytes: number
  totalBytes: number
  done: boolean
}

export interface TextFileStreamCallbacks {
  onChunk(data: string): void
  onProgress(progress: number): void
}

export type TextSourceReader = (
  onChunk: (chunk: string) => void,
  onProgress: (progress: number) => void,
) => Promise<void>

/** Browser File, including drag-and-drop in Electron. Yield periodically to keep
 * the view interactive. A stale reader stops before the next slice. */
export async function streamFileContent(
  file: File,
  onChunk: (data: string) => void,
  onProgress: (percent: number) => void,
  preserveByteOffsets = false,
): Promise<void> {
  const source = await openBinarySource(file)
  const decoder = new TextDecoder('utf-8', { ignoreBOM: preserveByteOffsets })
  let offset = 0
  let lastYield = performance.now()
  while (offset < source.size) {
    const block = await source.read(offset, Math.min(128 * 1024, source.size - offset))
    if (!block.byteLength) throw new Error('文件在读取过程中发生变化')
    offset += block.byteLength
    onChunk(decoder.decode(block, { stream: true }))
    onProgress((offset * 100) / source.size)
    if (performance.now() - lastYield >= 32) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      lastYield = performance.now()
    }
  }
  onChunk(decoder.decode())
}

/** Abort both browser slicing and desktop IPC pull loops on a source switch.
 * Native handles are closed by the reader's finally block. */
export function guardedTextReader(
  read: TextSourceReader,
  current: () => boolean,
): TextSourceReader {
  return (consume, progress) =>
    read(
      (chunk) => {
        if (!current()) throw new Error('文件导入已取消')
        consume(chunk)
      },
      (value) => {
        if (!current()) throw new Error('文件导入已取消')
        progress(value)
      },
    )
}

export class TextFileStreamService {
  private requestSequence = 0

  public constructor(private readonly ipc: IpcTransport) {}

  public async read(path: string, callbacks: TextFileStreamCallbacks): Promise<void> {
    const requestId = `${Date.now()}-${++this.requestSequence}`
    await this.ipc.invoke('text-file-stream-open', { path, requestId })

    try {
      for (;;) {
        const chunk = await this.ipc.invoke<TextFileStreamChunk>('text-file-stream-read', requestId)
        if (chunk.data) callbacks.onChunk(chunk.data)
        callbacks.onProgress(
          chunk.totalBytes <= 0 ? 100 : (chunk.processedBytes / chunk.totalBytes) * 100,
        )
        if (chunk.done) break
      }
    } finally {
      await this.ipc.invoke('text-file-stream-close', requestId).catch(() => undefined)
    }
  }
}
