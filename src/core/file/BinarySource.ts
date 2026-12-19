import type { BinarySource } from './BinaryBlocks'
export * from './BinaryBlocks'

/** Desktop reads verify the timestamp at each block, preventing a re-saved file from being spliced into an import. */
export async function openBinarySource(input: File | string): Promise<BinarySource> {
  if (typeof input !== 'string') {
    return {
      size: input.size,
      lastModified: input.lastModified,
      read: (offset, length) => {
        const part = input.slice(offset, offset + length)
        if (typeof part.arrayBuffer === 'function') return part.arrayBuffer()
        return new Promise<ArrayBuffer>((resolve, reject) => {
          const reader = new FileReader()
          reader.onerror = () => reject(reader.error)
          reader.onload = () => resolve(reader.result as ArrayBuffer)
          reader.readAsArrayBuffer(part)
        })
      },
    }
  }
  const api = window.electronAPI
  const { size, lastModified } = await api.binaryFileInfo(input)
  return {
    size,
    lastModified,
    read: (offset, length) => api.binaryFileRead(input, offset, length, lastModified),
  }
}
