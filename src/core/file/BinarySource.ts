export const BLOCK_BYTES = 1024 * 1024
export const MAX_MATERIALIZED_BYTES = 2 * 1024 ** 3

export interface BinarySource {
  size: number
  lastModified: number
  read(offset: number, length: number): Promise<ArrayBuffer>
}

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

export async function* binaryBlocks(
  source: BinarySource,
  offset = 0,
  length = source.size - offset,
  valid = () => true,
) {
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(length) ||
    offset < 0 ||
    length < 0 ||
    offset + length > source.size
  )
    throw new RangeError('文件读取范围无效')
  const end = offset + length
  while (offset < end) {
    if (!valid()) throw new Error('读取已取消')
    const n = Math.min(BLOCK_BYTES, end - offset)
    const block = await source.read(offset, n)
    if (!valid()) throw new Error('读取已取消')
    if (!block.byteLength || block.byteLength > n) throw new Error('文件在读取过程中发生变化')
    // Transfer to a worker detaches the buffer while the generator is suspended.
    offset += block.byteLength
    yield new Uint8Array(block)
  }
}

export async function readBytes(
  source: BinarySource,
  offset = 0,
  length = source.size - offset,
  valid = () => true,
): Promise<Uint8Array<ArrayBuffer>> {
  if (length > MAX_MATERIALIZED_BYTES) throw new Error('单次解码超过 2 GiB，请分段读取')
  let result: Uint8Array<ArrayBuffer> | undefined
  let filled = 0
  for await (const block of binaryBlocks(source, offset, length, valid)) {
    if (block.byteLength === length) return block
    result ??= new Uint8Array(length)
    result.set(block, filled)
    filled += block.byteLength
  }
  return result ?? new Uint8Array(0)
}
