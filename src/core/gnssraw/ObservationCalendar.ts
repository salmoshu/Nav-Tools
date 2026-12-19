import { gpsTimeToUtc, utcToGpsOffset } from '../gnss/GpsTime'
import type { MixedSummary } from '../data/MixedGnss'
import type { GnssRawDataset } from './types'

const WEEK = 604800000
const decoder = new TextDecoder('ascii')
const encoder = new TextEncoder()

// MSM has a time of week but no complete date. Only choose an integral week
// when the receiver clock in the same stream corroborates the resulting date.
function correction(firstGpsMs: number, summary: MixedSummary) {
  const start = summary.captureTimeMs
  if (start === undefined || summary.dateConflict || !Number.isFinite(firstGpsMs)) return null
  const gps = start + utcToGpsOffset(start)
  const offset = Math.round((gps - firstGpsMs) / WEEK) * WEEK
  if (Math.abs(firstGpsMs + offset - gps) > 12 * 3600000) return null
  return offset
}

/** Align epoch and satellite series together. Ephemeris reference times are absolute. */
export function alignObservationTime(data: GnssRawDataset, summary: MixedSummary) {
  if (!data.epochTimes.length) return true
  const first = data.epochTimes[0] * 1000
  const offset = correction(first + utcToGpsOffset(first), summary)
  if (offset === null) return false
  if (offset === 0) return true
  const shift = (utcS: number) =>
    gpsTimeToUtc(utcS * 1000 + utcToGpsOffset(utcS * 1000) + offset) / 1000
  for (const times of [data.epochTimes, ...Object.values(data.sats).map((sat) => sat.times)]) {
    for (let i = 0; i < times.length; i++) times[i] = shift(times[i])
  }
  for (const event of data.ephEvents) if (event.recvS) event.recvS = shift(event.recvS)
  return true
}

/** open-gnss-wasm produces RINEX 3.04 in GPS time. Preserve observation values,
 * spacing, fractions, line endings, and generation date. Only rewrite date columns. */
export function alignRinexObservation(bytes: Uint8Array, summary: MixedSummary) {
  let header = true
  let offset: number | null = null
  let epochs = 0
  let first: number | undefined
  let last: number | undefined
  for (let start = 0; start < bytes.length;) {
    const lf = bytes.indexOf(10, start)
    const end = lf === -1 ? bytes.length : lf
    const row = start
    start = end + 1
    if (!header && bytes[row] !== 62) continue
    const line = decoder.decode(bytes.subarray(row, Math.min(end, row + 80)))
    if (header) {
      if (line.includes('END OF HEADER')) {
        header = false
        continue
      }
      if (!/TIME OF (FIRST|LAST) OBS/.test(line)) continue
      if (!line.includes('GPS')) throw new Error('无法校准该 RINEX 时间系统')
    }
    const match =
      /^\s*(?:>\s*)?(\d{4})\s+(\d{1,2})\s+(\d{1,2})\s+(\d{1,2})\s+(\d{1,2})\s+(\d{1,2}(?:\.\d+)?)/.exec(
        line,
      )
    if (!match) throw new Error('RINEX 观测时间格式错误')
    const [, y, m, d, h, min, sec] = match
    const time =
      Date.UTC(Number(y), Number(m) - 1, Number(d), Number(h), Number(min)) + Number(sec) * 1000
    if (offset === null) offset = correction(time, summary)
    if (offset === null) throw new Error('无法从有效 RMC 或 ZDA 校准观测日期，请先核实录制时间')
    const adjusted = time + offset
    if (!header) {
      if (last !== undefined && adjusted < last) throw new Error('RINEX 观测时间发生倒退')
      first ??= adjusted
      last = adjusted
      epochs++
    }
    if (!offset) continue
    const date = new Date(adjusted)
    const parts = [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()]
    const prefix = header
      ? parts.map((v) => String(v).padStart(6, ' ')).join('')
      : '> ' + parts.map((v) => String(v).padStart(2, '0')).join(' ')
    bytes.set(encoder.encode(prefix), row)
  }
  if (!epochs) throw new Error('没有可导出的 RINEX 观测历元')
  return { epochs, first, last }
}
