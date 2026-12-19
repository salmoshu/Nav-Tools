// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  MixedGnssParser,
  concatenateBytes,
  readProtocol,
  scanMixedFile,
  solutionText,
  type MixedFrame,
} from '@/core/data/MixedGnss'
import { calculateNmeaChecksum } from '@/core/data/NmeaStreamParser'
import { MixedTimeline } from '@/core/file/MixedTimeline'
import { alignObservationTime, alignRinexObservation } from '@/core/gnssraw/ObservationCalendar'
import { emptyGnssRawDataset } from '@/core/gnssraw/types'
import { detectDataFormat } from '@/core/data/DataFormat'

const text = (s: string) => new TextEncoder().encode(s)
const sentence = (s: string) => text(s + '*' + calculateNmeaChecksum(s) + '\r\n')
const rmc = sentence('$GNRMC,030350.00,A,3100.000,N,12100.000,E,0,0,110225,,,A')
const rtcm = Uint8Array.from(
  Buffer.from('d300133ed00103000000000080000000000000000000a909c3', 'hex'),
)
const frameBytes = concatenateBytes([rmc, rtcm])
function sourceFor(bytes: Uint8Array) {
  return {
    size: bytes.byteLength,
    lastModified: 0,
    read: async (start: number, n: number) =>
      new Uint8Array(bytes.subarray(start, start + n)).buffer,
  }
}
const source = sourceFor(frameBytes)

describe('mixed playback and calendar', () => {
  it('detects content without an extension, reads the exact protocol streams and uses byte-end arrival times', async () => {
    expect(detectDataFormat(frameBytes, 'raw.dat', ['nmea', 'rtcm3', 'nmea-rtcm3'])).toEqual({
      format: 'nmea-rtcm3',
      evidence: 'content',
    })
    const timeline = new MixedTimeline([
      { position: rmc.length - 1, tick: 0 },
      { position: rmc.length, tick: 35 },
      { position: frameBytes.length, tick: 400 },
    ])
    const summary = await scanMixedFile(source, (batch) => {
      batch.forEach((f) => timeline.add(f))
    })
    expect(summary.captureTimeMs).toBe(Date.UTC(2025, 1, 11, 3, 3, 50))
    expect(timeline.finalize(100)).toBe('tag')
    expect(timeline.findPlaybackIndex(399)).toBe(0)
    expect(timeline.measurementElapsed(1)).toBe(0)
    const frames = await timeline.readPage(source, timeline.page(0), () => true)
    expect(frames.map((f) => f.elapsedMs)).toEqual([35, 400])
    expect(solutionText(frames)).toBe(new TextDecoder().decode(rmc))
    expect(concatenateBytes(frames.map((f) => f.bytes))).toEqual(frameBytes)
    for (const kind of ['rtcm3', 'nmea'] as const) {
      const out = await readProtocol({ name: 'raw.dat', source, summary }, kind)
      expect(new Uint8Array(out)).toEqual(kind === 'nmea' ? rmc : rtcm)
    }
  })
  it('retains same-time frame order and pages long input without retaining a full HEX copy', async () => {
    const rows = Array.from({ length: 10020 }, () => rtcm)
    const timeline = new MixedTimeline()
    const bytes = concatenateBytes(rows)
    const source = sourceFor(bytes)
    await scanMixedFile(source, (frames) => {
      frames.forEach((f) => timeline.add(f))
    })
    expect(timeline.finalize(20)).toBe('order')
    expect(timeline.getElapsedTime(9999)).toBe(199980)
    const page = timeline.page(5000)
    const frames = await timeline.readPage(source, page, () => true)
    expect(frames.length).toBeLessThan(1600)
    expect(frames[5000 - page.start]).toMatchObject({
      offset: 5000 * rtcm.length,
      kind: 'rtcm3',
      bytes: rtcm,
    })
    await expect(timeline.readPage(source, page, () => false)).rejects.toThrow()
  })
  it('corrects only whole GPS weeks and preserves all observation values and calendar columns', async () => {
    const summary = await scanMixedFile(source, () => {})
    const obs = text(
      'RINEX VERSION / TYPE\n  2026    12    22    03    04   08.0000000     GPS         TIME OF FIRST OBS   \n  2026    12    22    03    16   08.0000000     GPS         TIME OF LAST OBS    \nEND OF HEADER\n> 2026 12 22 03 04 08.0000000  0  1                     \nG03  20000000.123\n> 2026 12 22 03 16 08.0000000  0  1\nG03  20000000.987\n',
    )
    const original = new TextDecoder().decode(obs)
    expect(alignRinexObservation(obs, summary)).toEqual({
      epochs: 2,
      first: Date.UTC(2025, 1, 11, 3, 4, 8),
      last: Date.UTC(2025, 1, 11, 3, 16, 8),
    })
    expect(new TextDecoder().decode(obs)).toBe(
      original
        .replaceAll('2026    12    22', '2025     2    11')
        .replaceAll('2026 12 22', '2025 02 11'),
    )
    const data = emptyGnssRawDataset()
    data.epochTimes = [Date.UTC(2026, 11, 22, 3, 3, 50) / 1000]
    data.sats['1:1'] = { sys: 1, prn: 1, times: [...data.epochTimes], slots: [] }
    expect(alignObservationTime(data, summary)).toBe(true)
    expect(data.epochTimes).toEqual([summary.captureTimeMs! / 1000])
    expect(data.sats['1:1'].times).toEqual(data.epochTimes)
    expect(() => alignRinexObservation(obs, { ...summary, dateConflict: true })).toThrow()
    expect(() => alignRinexObservation(obs, { ...summary, captureTimeMs: undefined })).toThrow()
    expect(() =>
      alignRinexObservation(obs, { ...summary, captureTimeMs: summary.captureTimeMs! + 86400000 }),
    ).toThrow()
  })
  it('only trusts a D status RMC alongside a valid GGA at the same time', () => {
    const parser = new MixedGnssParser()
    const rmc = sentence('$GNRMC,030350.00,D,3100.000,N,12100.000,E,0,0,110225,,,D')
    parser.push(rmc, () => {})
    expect(parser.summary.captureTimeMs).toBeUndefined()
    parser.push(sentence('$GNGGA,030350.00,3100.000,N,12100.000,E,4,10,1,0,M,0,M,,'), () => {})
    parser.push(rmc, () => {})
    expect(parser.summary.captureTimeMs).toBe(Date.UTC(2025, 1, 11, 3, 3, 50))
  })
  it('accepts ZDA, flags conflicting days, and ignores an invalid RMC', () => {
    const parser = new MixedGnssParser()
    const receive = (_f: MixedFrame) => {}
    parser.push(sentence('$GNRMC,030350.00,V,,,,,,,110225,,,N'), receive)
    expect(parser.summary.captureTimeMs).toBeUndefined()
    parser.push(sentence('$GNZDA,030350.00,11,02,2025,00,00'), receive)
    expect(parser.summary.captureTimeMs).toBe(Date.UTC(2025, 1, 11, 3, 3, 50))
    parser.push(sentence('$GNRMC,030350.00,A,3100.000,N,12100.000,E,0,0,120225,,,A'), receive)
    expect(parser.summary.dateConflict).toBe(true)
  })
})

const local = process.env.NAV_TOOLS_MIXED_SAMPLE
if (local)
  it('aligns a field sample with its own RMC and verifies the WASM RINEX output', async () => {
    const { rtcm2rnx, RtcmDecoder } = await import('open-gnss-wasm')
    const source = sourceFor(readFileSync(local))
    const summary = await scanMixedFile(source, () => {})
    const input = { source, name: 'sample', summary }
    const rtc = new Uint8Array(await readProtocol(input, 'rtcm3'))
    const d = await RtcmDecoder.create()
    try {
      const events = [...d.push(rtc), ...d.flush()].filter((e) => e.kind === 'epoch')
      const data = emptyGnssRawDataset()
      data.epochTimes = events.map((e) => e.timeS)
      expect(alignObservationTime(data, summary)).toBe(true)
      expect(Math.abs(data.epochTimes[0] * 1000 - summary.captureTimeMs!)).toBeLessThan(10000)
      const files = await rtcm2rnx(rtc, 'sample')
      const obs = files.find((f) => f.name.endsWith('.obs'))!
      const times = alignRinexObservation(obs.data, summary)
      expect(times.epochs).toBe(events.length)
      console.log(
        'observation times',
        times.epochs,
        new Date(times.first!).toISOString(),
        new Date(times.last!).toISOString(),
      )
      const verifier = await RtcmDecoder.create()
      try {
        verifier.pushRnx(obs.data)
        const parsed = verifier.flush().filter((e) => e.kind === 'epoch')
        expect(parsed.length).toBe(events.length)
        expect(parsed.map((e) => e.timeS)).toEqual(data.epochTimes)
      } finally {
        verifier.destroy()
      }
    } finally {
      d.destroy()
    }
  })
