// FFmpeg's FLV muxer provides length-delimited AVC access units, including
// presentation timestamps and the configuration record WebCodecs expects.
// Views into the receive buffer are only valid during the synchronous callback.
export type AvcPacket =
  | { kind: 'config'; codec: string; description: Uint8Array<ArrayBuffer> }
  | { kind: 'key' | 'delta'; timestamp: number; data: Uint8Array<ArrayBuffer> }

const MAX_TAG = 8 * 1024 * 1024

function uint24(bytes: Uint8Array, i: number): number {
  return (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2]
}

export class FlvAvcParser {
  private buffer = new Uint8Array(64 * 1024)
  private length = 0
  private hasHeader = false

  public push(chunk: Uint8Array, consume: (packet: AvcPacket) => void): void {
    const required = this.length + chunk.length
    if (required > MAX_TAG + 1024 * 1024) throw new Error('FLV buffer limit')
    if (required > this.buffer.length) {
      const larger = new Uint8Array(Math.max(required, this.buffer.length * 2))
      larger.set(this.buffer.subarray(0, this.length))
      this.buffer = larger
    }
    const bytes = this.buffer
    bytes.set(chunk, this.length)
    this.length = required
    let offset = 0
    if (!this.hasHeader) {
      if (this.length < 9) return
      if (uint24(bytes, 0) !== 0x464c56 || bytes[3] !== 1) throw new Error('Invalid FLV header')
      const start = new DataView(bytes.buffer).getUint32(5)
      if (start < 9 || start > 4096) throw new Error('Invalid FLV offset')
      if (this.length < start + 4) return
      offset = start + 4 // PreviousTagSize0
      this.hasHeader = true
    }

    while (this.length - offset >= 11) {
      const size = uint24(bytes, offset + 1)
      if (size > MAX_TAG) throw new Error('FLV tag limit')
      const payload = offset + 11
      const end = payload + size
      if (this.length < end + 4) break
      if (bytes[offset] === 9) {
        const flags = bytes[payload]
        if (size < 5 || flags & 0x80 || (flags & 15) !== 7) throw new Error('Not AVC')
        const type = bytes[payload + 1]
        const data = bytes.subarray(payload + 5, end)
        if (type === 0) {
          if (data.length < 7 || data[0] !== 1) throw new Error('Invalid AVC configuration')
          const profile = uint24(data, 1).toString(16).padStart(6, '0')
          consume({ kind: 'config', codec: 'avc1.' + profile, description: data.slice() })
        } else if (type === 1 && data.length) {
          const dts = bytes[offset + 7] * 0x1000000 + uint24(bytes, offset + 4)
          const compositionTime = (uint24(bytes, payload + 2) << 8) >> 8 // signed 24-bit ms
          const timestamp = (dts + compositionTime) * 1000
          consume({ kind: flags >> 4 === 1 ? 'key' : 'delta', timestamp, data })
        }
      }
      offset = end + 4 // PreviousTagSize
    }
    if (offset) {
      if (offset < this.length) bytes.copyWithin(0, offset, this.length)
      this.length -= offset
    }
  }
}
