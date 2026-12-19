import { validateNmeaChecksum } from '../data/NmeaStreamParser'
import { gpsTimeToUtc } from '../gnss/GpsTime'
import { MovingBaseParser, type MovingBaseEpoch } from './MovingBase'

/**
 * Parser for the text solution formats emitted by Open-GNSS/RTKLIB.
 *
 * RTKLIB uses the .pos suffix for several text layouts.  The header emitted
 * by solution.c is the format contract, so rows are decoded from the header
 * instead of assuming one fixed set of columns.
 */

export type RtkSolutionFormat = 'llh' | 'xyz' | 'enu' | 'moving-base' | 'moving-base-csv'
export type RtkSolutionTimeFormat = 'hms' | 'tow'
export type RtkSolutionTimeSystem = 'gpst' | 'utc' | 'jst'

export interface RtkSolutionReference {
  latitude: number
  longitude: number
  height: number
}

export interface RtkSolution {
  time: string
  timeSystem?: RtkSolutionTimeSystem
  latitude: number
  longitude: number
  height: number
  quality: number
  satellites: number | null
  movingBase?: MovingBaseEpoch
  sdn: number | null
  sde: number | null
  sdu: number | null
  sdne: number | null
  sdeu: number | null
  sdun: number | null
  age: number | null
  ratio: number | null
  format: RtkSolutionFormat
  raw: string
}

export interface RtkSolutionParserOptions {
  format?: RtkSolutionFormat
  timeFormat?: RtkSolutionTimeFormat
  timeSystem?: RtkSolutionTimeSystem
  dms?: boolean
  reference?: RtkSolutionReference
}

/** Convert the GGA quality indicator to the quality codes used in RTKLIB .pos files. */
export function nmeaQualityToRtkQuality(quality: number): number {
  return [0, 5, 4, 6, 1, 2, 7, 0, 0, 0][quality] ?? 0
}

interface RtkSolutionParserState {
  format: RtkSolutionFormat
  timeFormat: RtkSolutionTimeFormat
  timeSystem?: RtkSolutionTimeSystem
  dms: boolean
  reference?: RtkSolutionReference
}

const GPS_EPOCH_MS = Date.UTC(1980, 0, 6)
const GPS_WEEK_MS = 7 * 86_400_000
const WGS84_A = 6378137
const WGS84_E2 = 6.6943799901413165e-3

function finite(value: string | undefined): number | null {
  if (value === undefined || value.trim() === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function integer(value: string | undefined): number | null {
  const parsed = finite(value)
  return parsed !== null && Number.isInteger(parsed) ? parsed : null
}

function splitFields(line: string): string[] {
  return line.trim().replace(/[,;]+/g, ' ').split(/\s+/).filter(Boolean)
}

function dmsToDegrees(degrees: number, minutes: number, seconds: number): number {
  const sign = degrees < 0 || Object.is(degrees, -0) ? -1 : 1
  return sign * (Math.abs(degrees) + Math.abs(minutes) / 60 + Math.abs(seconds) / 3600)
}

function degreesToRadians(value: number): number {
  return (value * Math.PI) / 180
}

function radiansToDegrees(value: number): number {
  return (value * 180) / Math.PI
}

export function ecefToLlh(x: number, y: number, z: number): RtkSolutionReference | null {
  const p = Math.hypot(x, y)
  if (!Number.isFinite(p) || !Number.isFinite(z) || p < 1e-9) return null

  let latitude = Math.atan2(z, p * (1 - WGS84_E2))
  let height = 0
  for (let iteration = 0; iteration < 12; iteration += 1) {
    const sinLatitude = Math.sin(latitude)
    const normalRadius = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLatitude * sinLatitude)
    height = p / Math.cos(latitude) - normalRadius
    const nextLatitude = Math.atan2(
      z,
      p * (1 - (WGS84_E2 * normalRadius) / (normalRadius + height)),
    )
    if (Math.abs(nextLatitude - latitude) < 1e-12) {
      latitude = nextLatitude
      break
    }
    latitude = nextLatitude
  }

  const sinLatitude = Math.sin(latitude)
  const normalRadius = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLatitude * sinLatitude)
  height = p / Math.cos(latitude) - normalRadius
  return {
    latitude: radiansToDegrees(latitude),
    longitude: radiansToDegrees(Math.atan2(y, x)),
    height,
  }
}

function llhToEcef(reference: RtkSolutionReference): [number, number, number] {
  const latitude = degreesToRadians(reference.latitude)
  const longitude = degreesToRadians(reference.longitude)
  const sinLatitude = Math.sin(latitude)
  const cosLatitude = Math.cos(latitude)
  const normalRadius = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLatitude * sinLatitude)
  return [
    (normalRadius + reference.height) * cosLatitude * Math.cos(longitude),
    (normalRadius + reference.height) * cosLatitude * Math.sin(longitude),
    (normalRadius * (1 - WGS84_E2) + reference.height) * sinLatitude,
  ]
}

function enuToLlh(
  east: number,
  north: number,
  up: number,
  reference: RtkSolutionReference,
): RtkSolutionReference | null {
  const [x0, y0, z0] = llhToEcef(reference)
  const latitude = degreesToRadians(reference.latitude)
  const longitude = degreesToRadians(reference.longitude)
  const sinLatitude = Math.sin(latitude)
  const cosLatitude = Math.cos(latitude)
  const sinLongitude = Math.sin(longitude)
  const cosLongitude = Math.cos(longitude)
  const x =
    x0 - sinLongitude * east - sinLatitude * cosLongitude * north + cosLatitude * cosLongitude * up
  const y =
    y0 + cosLongitude * east - sinLatitude * sinLongitude * north + cosLatitude * sinLongitude * up
  const z = z0 + cosLatitude * north + sinLatitude * up
  return ecefToLlh(x, y, z)
}

function normalizeCalendarTime(date: string, time: string): string | null {
  const dateMatch = date.match(/^(\d{4})[/-](\d{2})[/-](\d{2})$/)
  const timeMatch = time.match(/^(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)$/)
  if (!dateMatch || !timeMatch) return null
  const year = Number(dateMatch[1])
  const month = Number(dateMatch[2])
  const day = Number(dateMatch[3])
  const hour = Number(timeMatch[1])
  const minute = Number(timeMatch[2])
  const second = Number(timeMatch[3])
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    !Number.isInteger(hour) ||
    !Number.isInteger(minute) ||
    !Number.isFinite(second) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second >= 60
  ) {
    return null
  }
  return `${String(year).padStart(4, '0')}/${String(month).padStart(2, '0')}/${String(day).padStart(2, '0')} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${second.toFixed(3).padStart(6, '0')}`
}

export function towToCalendarTime(week: number, tow: number): string | null {
  if (!Number.isInteger(week) || week < 0 || !Number.isFinite(tow) || tow < 0 || tow >= 604800) {
    return null
  }
  const date = new Date(GPS_EPOCH_MS + week * GPS_WEEK_MS + Math.round(tow * 1000))
  if (!Number.isFinite(date.getTime())) return null
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  const hour = String(date.getUTCHours()).padStart(2, '0')
  const minute = String(date.getUTCMinutes()).padStart(2, '0')
  const seconds = (date.getUTCSeconds() + date.getUTCMilliseconds() / 1000)
    .toFixed(3)
    .padStart(6, '0')
  return `${year}/${month}/${day} ${hour}:${minute}:${seconds}`
}

/** Read a solution's comparison clock without modifying the solver's displayed time. */
export function rtkSolutionUtcTimeMs(
  solution: Pick<RtkSolution, 'time' | 'timeSystem'>,
): number | null {
  const match = solution.time.match(/^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)$/)
  if (!match) return null
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number)
  const minuteStart = new Date(Date.UTC(year, month - 1, day, hour, minute))
  if (
    minuteStart.getUTCFullYear() !== year ||
    minuteStart.getUTCMonth() !== month - 1 ||
    minuteStart.getUTCDate() !== day ||
    minuteStart.getUTCHours() !== hour ||
    minuteStart.getUTCMinutes() !== minute ||
    second >= 60
  ) {
    return null
  }
  const timeMs = minuteStart.getTime() + Math.round(second * 1000)
  if (solution.timeSystem === 'gpst') return gpsTimeToUtc(timeMs)
  if (solution.timeSystem === 'jst') return timeMs - 9 * 3_600_000
  return timeMs
}

function parseReference(
  text: string,
  dms: boolean,
  format: RtkSolutionFormat,
): RtkSolutionReference | undefined {
  const values = splitFields(text)
    .map((value) => finite(value))
    .filter((value): value is number => value !== null)
  if (format === 'xyz' && values.length >= 3)
    return ecefToLlh(values[0], values[1], values[2]) ?? undefined
  if (values.length < (dms ? 7 : 3)) return undefined
  if (dms) {
    return {
      latitude: dmsToDegrees(values[0], values[1], values[2]),
      longitude: dmsToDegrees(values[3], values[4], values[5]),
      height: values[6],
    }
  }
  return { latitude: values[0], longitude: values[1], height: values[2] }
}

function updateStateFromHeader(line: string, state: RtkSolutionParserState): void {
  const text = line.trim()
  if (!text.startsWith('%') && !text.startsWith('+')) return
  const timeSystem = /^[%+]\s*(GPST|UTC|JST)\b/i.exec(text)?.[1]
  if (timeSystem) state.timeSystem = timeSystem.toLowerCase() as RtkSolutionTimeSystem
  if (/latitude\(d'"\)/i.test(text)) {
    state.format = 'llh'
    state.dms = true
  } else if (/latitude\(deg\)/i.test(text)) {
    state.format = 'llh'
    state.dms = false
  } else if (/x-ecef\(m\)/i.test(text)) {
    state.format = 'xyz'
    state.dms = false
  } else if (/e-baseline\(m\)/i.test(text)) {
    state.format = 'enu'
    state.dms = false
  }
  const referenceMatch = text.match(/(?:ref|slave)\s+pos\s*:\s*(.*)$/i)
  if (referenceMatch) {
    const reference = parseReference(referenceMatch[1], state.dms, state.format)
    if (reference) state.reference = reference
  }
}

function parseTime(
  fields: string[],
  state: RtkSolutionParserState,
): { time: string; timeSystem?: RtkSolutionTimeSystem; offset: number } | null {
  if (fields.length >= 2 && /^(\d{4})[/-]\d{2}[/-]\d{2}$/.test(fields[0])) {
    const time = normalizeCalendarTime(fields[0], fields[1])
    return time ? { time, timeSystem: state.timeSystem, offset: 2 } : null
  }
  if (fields.length >= 2 && state.timeFormat === 'tow') {
    const week = integer(fields[0])
    const tow = finite(fields[1])
    const time = week !== null && tow !== null ? towToCalendarTime(week, tow) : null
    return time ? { time, timeSystem: state.timeSystem ?? 'gpst', offset: 2 } : null
  }
  if (fields.length >= 2 && /^\d+$/.test(fields[0]) && /^\d+(?:\.\d+)?$/.test(fields[1])) {
    const week = integer(fields[0])
    const tow = finite(fields[1])
    const time = week !== null && tow !== null ? towToCalendarTime(week, tow) : null
    return time ? { time, timeSystem: state.timeSystem ?? 'gpst', offset: 2 } : null
  }
  return null
}

export class RtkSolutionParser {
  private readonly state: RtkSolutionParserState
  private readonly baseline = new MovingBaseParser()
  /** Also set for status-only legacy rows that cannot produce a position. */
  public lastMovingBase: MovingBaseEpoch | null = null

  /** An explicitly missing position is an epoch boundary, not a point at the origin. */
  public get lastGap() {
    const mb = this.lastMovingBase
    if (!mb || mb.rover) return null
    const time = towToCalendarTime(mb.week, mb.tow)
    return time ? { time, movingBase: mb, quality: mb.quality ?? -1 } : null
  }

  public constructor(options: RtkSolutionParserOptions = {}) {
    this.state = {
      format: options.format ?? 'llh',
      timeFormat: options.timeFormat ?? 'hms',
      timeSystem: options.timeSystem,
      dms: options.dms ?? false,
      reference: options.reference,
    }
  }

  public reset(): void {
    this.baseline.reset()
    this.lastMovingBase = null
    this.state.format = 'llh'
    this.state.timeFormat = 'hms'
    this.state.timeSystem = undefined
    this.state.dms = false
    this.state.reference = undefined
  }

  public addLine(line: string): RtkSolution | null {
    this.lastMovingBase = null
    const raw = line.trim()
    if (!raw) return null
    const mb = this.baseline.parse(raw, this.state.format.startsWith('moving-base'))
    if (mb !== undefined) {
      this.lastMovingBase = mb
      if (!mb?.rover) return null
      const time = towToCalendarTime(mb.week, mb.tow)
      const position = ecefToLlh(...mb.rover)
      if (!position || !time) return null
      const [sde, sdn, sdu, sdne, sdun, sdeu] = mb.uncertainty
      return {
        ...position,
        time,
        timeSystem: 'gpst',
        format: 'moving-base',
        movingBase: mb,
        raw,
        // Legacy rows only carry the fixed flag. Unclassified is distinct from Q=0.
        quality: mb.quality ?? (mb.fixed ? 1 : -1),
        satellites: mb.satellites,
        sde: sde ?? null,
        sdn: sdn ?? null,
        sdu: sdu ?? null,
        sdne: sdne ?? null,
        sdun: sdun ?? null,
        sdeu: sdeu ?? null,
        age: null,
        ratio: mb.ratio,
      }
    }
    if (raw.startsWith('%') || raw.startsWith('+')) {
      updateStateFromHeader(raw, this.state)
      if (/\bGPST\b.*\b(?:latitude|x-ecef|e-baseline)/i.test(raw)) {
        this.state.timeFormat = 'hms'
      }
      return null
    }

    const fields = splitFields(raw)
    const parsedTime = parseTime(fields, this.state)
    if (!parsedTime) return null
    let index = parsedTime.offset
    const positionCount = this.state.format === 'llh' && this.state.dms ? 7 : 3
    if (fields.length < index + positionCount + 2) return null

    let position: RtkSolutionReference | null = null
    if (this.state.format === 'llh') {
      if (this.state.dms) {
        const values = fields.slice(index, index + 7).map((value) => finite(value))
        if (values.some((value) => value === null)) return null
        position = {
          latitude: dmsToDegrees(values[0] as number, values[1] as number, values[2] as number),
          longitude: dmsToDegrees(values[3] as number, values[4] as number, values[5] as number),
          height: values[6] as number,
        }
      } else {
        const latitude = finite(fields[index])
        const longitude = finite(fields[index + 1])
        const height = finite(fields[index + 2])
        if (latitude === null || longitude === null || height === null) return null
        position = { latitude, longitude, height }
      }
    } else if (this.state.format === 'xyz') {
      const x = finite(fields[index])
      const y = finite(fields[index + 1])
      const z = finite(fields[index + 2])
      if (x === null || y === null || z === null) return null
      position = ecefToLlh(x, y, z)
    } else {
      const east = finite(fields[index])
      const north = finite(fields[index + 1])
      const up = finite(fields[index + 2])
      if (east === null || north === null || up === null || !this.state.reference) return null
      position = enuToLlh(east, north, up, this.state.reference)
    }
    if (!position) return null
    index += positionCount

    const quality = integer(fields[index])
    const satellites = integer(fields[index + 1])
    if (quality === null || satellites === null || quality < 0 || quality > 9 || satellites < 0)
      return null
    index += 2

    const accuracy = [
      finite(fields[index]),
      finite(fields[index + 1]),
      finite(fields[index + 2]),
      finite(fields[index + 3]),
      finite(fields[index + 4]),
      finite(fields[index + 5]),
    ]
    const hasAccuracy = accuracy.some((value) => value !== null)
    if (fields.length >= index + 6) index += 6
    const age = finite(fields[index])
    const ratio = finite(fields[index + 1])

    return {
      time: parsedTime.time,
      timeSystem: parsedTime.timeSystem,
      latitude: position.latitude,
      longitude: position.longitude,
      height: position.height,
      quality,
      satellites,
      sdn: hasAccuracy ? accuracy[0] : null,
      sde: hasAccuracy ? accuracy[1] : null,
      sdu: hasAccuracy ? accuracy[2] : null,
      sdne: hasAccuracy ? accuracy[3] : null,
      sdeu: hasAccuracy ? accuracy[4] : null,
      sdun: hasAccuracy ? accuracy[5] : null,
      age,
      ratio,
      format: this.state.format,
      raw,
    }
  }
}

export function parseRtkSolutionLine(
  line: string,
  options: RtkSolutionParserOptions = {},
): RtkSolution | null {
  return new RtkSolutionParser(options).addLine(line)
}

export class NmeaRtkSolutionParser {
  private date = ''

  public reset(): void {
    this.date = ''
  }

  public addLine(
    sentence: string,
  ): { solution: RtkSolution; satelliteCount: number | null } | null {
    if (!/^\$[A-Z]{2}(RMC|GGA),/.test(sentence) || !validateNmeaChecksum(sentence)) return null
    const fields = sentence.split('*')[0].split(',')
    if (fields[0].endsWith('RMC')) {
      const date = fields[9] ?? ''
      if (/^\d{6}$/.test(date)) {
        const year = Number(date.slice(4)) < 80 ? '20' : '19'
        this.date = year + date.slice(4) + '/' + date.slice(2, 4) + '/' + date.slice(0, 2)
      }
      return null
    }
    if (!this.date || !fields[2] || !fields[4]) return null
    const clock = fields[1]
    const time = normalizeCalendarTime(
      this.date,
      clock.slice(0, 2) + ':' + clock.slice(2, 4) + ':' + clock.slice(4),
    )
    const latitude = nmeaCoordinate(fields[2], fields[3])
    const longitude = nmeaCoordinate(fields[4], fields[5])
    const height = Number(fields[9]) + Number(fields[11] || 0)
    if (!(
      time &&
      Math.abs(latitude) <= 90 &&
      Math.abs(longitude) <= 180 &&
      Number.isFinite(height)
    ))
      return null
    const satelliteCount = integer(fields[7])
    return {
      satelliteCount,
      solution: {
        time,
        timeSystem: 'utc',
        latitude,
        longitude,
        height,
        quality: nmeaQualityToRtkQuality(Number(fields[6])),
        satellites: satelliteCount ?? 0,
        sdn: null,
        sde: null,
        sdu: null,
        sdne: null,
        sdeu: null,
        sdun: null,
        age: finite(fields[13]),
        ratio: null,
        format: 'llh',
        raw: sentence,
      },
    }
  }
}

function nmeaCoordinate(text: string, direction: string): number {
  const value = Number(text)
  const degrees = Math.floor(value / 100) + (value % 100) / 60
  return direction === 'S' || direction === 'W' ? -degrees : degrees
}
