import { describe, expect, it } from 'vitest'
import { FlvAvcParser, type AvcPacket } from '@/core/camera/FlvAvcParser'

const header = [70, 76, 86, 1, 1, 0, 0, 0, 9, 0, 0, 0, 0]
const avcC = [1, 0x64, 0, 0x1f, 255, 225, 0, 2, 0x67, 0x64, 1, 0, 1, 0x68]

function tag(payload: number[], timestamp = 0, type = 9): number[] {
  const byte = (shift: number) => (timestamp >>> shift) & 255
  return [
    type,
    0,
    0,
    payload.length,
    byte(16),
    byte(8),
    byte(0),
    byte(24),
    0,
    0,
    0,
    ...payload,
    0,
    0,
    0,
    payload.length + 11,
  ]
}

describe('FFmpeg AVC stream framing', () => {
  it('handles split headers, metadata, signed composition offsets and extended timestamps', () => {
    const stream = Uint8Array.from([
      ...header,
      ...tag([1, 2, 3], 0, 18),
      ...tag([0x17, 0, 0, 0, 0, ...avcC]),
      ...tag([0x17, 1, 0, 0, 2, 0, 0, 0, 1, 0x65], 0x01000010),
      ...tag([0x27, 1, 255, 255, 254, 0, 0, 0, 1, 0x41], 0x01000020),
      ...tag([0x17, 2, 0, 0, 0]),
    ])
    for (const step of [1, 3, 13, 20, stream.length]) {
      const parser = new FlvAvcParser()
      const packets: AvcPacket[] = []
      for (let offset = 0; offset < stream.length; offset += step) {
        parser.push(stream.subarray(offset, offset + step), (packet) => {
          packets.push(packet.kind === 'config' ? packet : { ...packet, data: packet.data.slice() })
        })
      }
      expect(packets).toEqual([
        { kind: 'config', codec: 'avc1.64001f', description: Uint8Array.from(avcC) },
        { kind: 'key', timestamp: 0x01000012 * 1000, data: Uint8Array.of(0, 0, 0, 1, 0x65) },
        { kind: 'delta', timestamp: 0x0100001e * 1000, data: Uint8Array.of(0, 0, 0, 1, 0x41) },
      ])
    }
  })

  it('rejects unknown codecs, corrupt headers and oversized tags before buffering them', () => {
    for (const input of [
      Array(15).fill(0),
      [...header, ...tag([0x90, 1, 2, 3, 4])],
      [...header, ...tag([0x17, 0, 0, 0, 0, 1])],
      [...header, 9, 0xff, 0xff, 0xff, ...Array(7).fill(0)],
    ]) {
      expect(() => new FlvAvcParser().push(Uint8Array.from(input), () => {})).toThrow()
    }
  })
})
