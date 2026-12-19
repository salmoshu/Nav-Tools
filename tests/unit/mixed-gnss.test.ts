import { it, expect, describe } from 'vitest'
import { readFileSync } from 'node:fs'
import { calculateNmeaChecksum } from '@/core/data/NmeaStreamParser'
import {
  MixedGnssParser,
  concatenateBytes,
  scanMixedFile,
  sniffMixedGnss,
  type MixedFrame,
} from '@/core/data/MixedGnss'
import { crc24q } from '@/core/gnssraw/RtcmFileAccess'
const text = (input: string) => new TextEncoder().encode(input)
const nmea = (time: string) => {
  const body = '$GNGGA,' + time + ',3100.000,N,12100.000,E,4,11,0.9,15,M,10,M,,'
  return text(body + '*' + calculateNmeaChecksum(body) + '\r\n')
}
function binary(payload: Uint8Array) {
  const b = concatenateBytes([
    Uint8Array.of(211, payload.length >> 8, payload.length & 255),
    payload,
    new Uint8Array(3),
  ])
  const crc = crc24q(b, 0, b.length - 3)
  b.set([crc >> 16, crc >> 8, crc], b.length - 3)
  return b
}
const hidden = nmea('010101.00')
const frame = binary(
  concatenateBytes([Uint8Array.of(0x43, 0x50, 211, 13, 10), hidden, Uint8Array.of(255, 10)]),
)
const mixed = concatenateBytes([nmea('235959.00'), frame, nmea('000000.00'), frame])
function split(input: Uint8Array, cut: number) {
  const parser = new MixedGnssParser()
  const frames: MixedFrame[] = []
  parser.push(input.subarray(0, cut), (item) => frames.push(item))
  parser.push(input.subarray(cut), (item) => frames.push(item))
  parser.finish((item) => frames.push(item))
  return { summary: parser.summary, frames }
}
describe('binary GNSS framing', () => {
  it('counts observed GGA fix interruptions, crossing midnight and retaining an open tail', () => {
    const report = (time: string, quality: number, used: number, lat = '3100.000') => {
      const body =
        '$GNGGA,' + time + ',' + lat + ',N,12100.000,E,' + quality + ',' + used + ',0.9,15,M,10,M,,'
      return text(body + '*' + calculateNmeaChecksum(body) + '\r\n')
    }
    const stream = concatenateBytes([
      report('235955.00', 0, 0),
      report('235956.00', 5, 9),
      frame,
      report('235957.00', 4, 18),
      report('235958.00', 4, 30, '3160.000'),
      report('235959.50', 0, 0),
      frame,
      report('000000.00', 5, 13),
      report('000002.00', 4, 21),
      report('000001.00', 5, 11),
      report('250000.00', 4, 22),
      report('000004.00', 5, 16),
    ])
    expect(split(stream, 53).summary.receiver).toEqual({
      valid: 6,
      fixed: 2,
      noFix: 2,
      invalid: 2,
      interruptions: 2,
      recoveries: 1,
      longestRecoveryMs: 2500,
      minSatellites: 9,
      maxSatellites: 21,
      outOfOrder: 1,
    })
    expect(split(mixed, 2).summary.receiver).toMatchObject({
      valid: 2,
      fixed: 2,
      interruptions: 0,
      longestRecoveryMs: null,
    })
  })

  it('owns the complete RTCM payload, including fake ASCII sentences and line breaks', () => {
    expect(sniffMixedGnss(frame)).toBe(false)
    expect(sniffMixedGnss(mixed)).toBe(true)
    const baseline = split(mixed, 0)
    expect(baseline.frames.map((r) => r.kind)).toEqual(['nmea', 'rtcm3', 'nmea', 'rtcm3'])
    expect(baseline.frames.map((r) => r.elapsedMs)).toEqual([0, 0, 1000, 1000])
    // Compare the entire frame and its bytes at every split without recursing into each typed-array element.
    const snapshot = (result: ReturnType<typeof split>) => ({
      ...result,
      frames: result.frames.map(({ bytes, ...meta }) => ({
        ...meta,
        bytes: Buffer.from(bytes).toString('hex'),
      })),
    })
    const expected = snapshot(baseline)
    for (let i = 1; i <= mixed.length; i++) expect(snapshot(split(mixed, i))).toEqual(expected)
  })
  it('accounts for unknown ranges and corrupt frames, including one-byte packets and a truncated tail', () => {
    const badNmea = nmea('123456.00')
    badNmea[12] ^= 1
    const badRtcm = binary(Uint8Array.of(10, 20, 30))
    badRtcm[4] ^= 1
    const input = concatenateBytes([
      text('noise'),
      badNmea,
      badRtcm,
      mixed,
      Uint8Array.of(211, 3, 2),
    ])
    const parser = new MixedGnssParser(),
      frames: MixedFrame[] = []
    for (const byte of input) parser.push(Uint8Array.of(byte), (f) => frames.push(f))
    parser.finish((f) => frames.push(f))
    expect(parser.summary).toMatchObject({
      nmea: 2,
      rtcm3: 2,
      unknownBytes: 8,
      checksumErrors: 1,
      crcErrors: 1,
      totalBytes: input.length,
    })
    expect(parser.summary.unknownRanges).toEqual([
      { offset: 0, length: 5 },
      { offset: input.length - 3, length: 3 },
    ])
    expect(concatenateBytes(frames.map((f) => f.bytes))).toEqual(input)
  })
  it('survives short binary reads and retains the exact byte order', async () => {
    const frames: MixedFrame[] = []
    const summary = await scanMixedFile(
      {
        size: mixed.length,
        lastModified: 0,
        read: async (offset, n) => mixed.slice(offset, offset + Math.min(7, n)).buffer,
      },
      (batch) => {
        frames.push(...batch)
      },
    )
    expect(summary.totalBytes).toBe(mixed.length)
    expect(concatenateBytes(frames.map((f) => f.bytes))).toEqual(mixed)
    expect(concatenateBytes(frames.filter((f) => f.kind === 'rtcm3').map((f) => f.bytes))).toEqual(
      concatenateBytes([frame, frame]),
    )
  })
})
const fieldSample = process.env.NAV_TOOLS_MIXED_SAMPLE
if (fieldSample)
  it('round-trips a local field sample in unaligned blocks without copying the dataset into the repository', () => {
    const bytes = readFileSync(fieldSample)
    for (const chunkSize of [17, 1024, 65537, 1048576]) {
      const parser = new MixedGnssParser()
      let cursor = 0
      const receive = (row: MixedFrame) => {
        if (
          row.offset !== cursor ||
          !bytes.subarray(cursor, cursor + row.bytes.length).equals(row.bytes)
        )
          throw new Error('byte mismatch at ' + cursor)
        cursor += row.bytes.length
      }
      for (let i = 0; i < bytes.length; i += chunkSize)
        parser.push(bytes.subarray(i, i + chunkSize), receive)
      parser.finish(receive)
      expect(cursor).toBe(bytes.length)
      expect(parser.summary.nmea).toBeGreaterThan(0)
      expect(parser.summary.rtcm3).toBeGreaterThan(0)
      console.log(
        'field sample',
        chunkSize,
        parser.summary.nmea,
        parser.summary.rtcm3,
        parser.summary.unknownBytes,
        parser.summary.checksumErrors,
        parser.summary.crcErrors,
      )
    }
  })
