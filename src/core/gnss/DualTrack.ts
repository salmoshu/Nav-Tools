import { createLocalFrame } from './LocalFrame'
import {
  MS_PER_DAY,
  NmeaCalendar,
  ggaFix,
  nmeaClockMs,
  nmeaCoordinates,
  nmeaDateMs,
  zdaDateMs,
  nmeaNumber,
  rmcModeToQuality,
  rtkQualityToGnssQuality,
} from './NmeaFix'
import { NmeaStreamParser, validateNmeaChecksum } from '@/core/data/NmeaStreamParser'
import { detectGnssTextParser, type GnssTextParser } from '@/core/data/GnssTextFormat'
import { RtkSolutionParser, rtkSolutionUtcTimeMs } from '@/core/gnsslib/RtkSolution'

export const TRACK_TIME_TOLERANCE_MS = 25

export interface TrackEpoch {
  timeMs: number
  timeLabel: string
  latitude: number
  longitude: number
  height: number | null
  quality: number
  speedKmh?: number | null
}

export interface EnuTrackEpoch extends TrackEpoch {
  east: number
  north: number
  up: number
}

export interface TrackDifference {
  mainIndex: number
  referenceIndex: number
  timeMs: number
  timeLabel: string
  east: number
  north: number
  up: number | null
  quality: number
}

export interface TrackComparison {
  trackA: EnuTrackEpoch[]
  trackB: EnuTrackEpoch[]
  differences: TrackDifference[]
}

export interface ParsedTrackFile {
  format: GnssTextParser
  points: TrackEpoch[]
}

export interface TrackEpochHistory {
  readonly length: number
  readonly fields: readonly string[]
  getTimestamp(index: number): number
  getValue(field: string, index: number): number | null
  formatTime(index: number): string
}

function atTimestamp(history: TrackEpochHistory, timestamp: number): number {
  let lo = 0,
    hi = history.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (history.getTimestamp(mid) < timestamp) lo = mid + 1
    else hi = mid
  }
  return lo < history.length && history.getTimestamp(lo) === timestamp ? lo : -1
}

/** The live map stores complete fixes. Only legacy histories need a timestamp join. */
export function readPrimaryTrackEpochs(
  mapHistory: TrackEpochHistory,
  positionHistory: TrackEpochHistory,
  statusHistory?: TrackEpochHistory,
  start = 0,
  end = mapHistory.length,
): TrackEpoch[] {
  const ownHeight = mapHistory.fields.includes('HEIGHT')
  if (!ownHeight && statusHistory && positionHistory.length === 0) return []
  const points: TrackEpoch[] = []
  const hasUtc = mapHistory.fields.includes('UTC_TIME')
  let anchor: number | null = null
  if (hasUtc && mapHistory.length) {
    const last = mapHistory.length - 1
    const utc = mapHistory.getValue('UTC_TIME', last)
    if (utc !== null) anchor = utc - mapHistory.getTimestamp(last)
  }
  for (let index = start; index < Math.min(end, mapHistory.length); index++) {
    const latitude = mapHistory.getValue('LATITUDE', index)
    const longitude = mapHistory.getValue('LONGITUDE', index)
    if (
      latitude === null ||
      longitude === null ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180
    )
      continue
    const timestamp = mapHistory.getTimestamp(index)
    const utc = hasUtc ? mapHistory.getValue('UTC_TIME', index) : null
    const quality = mapHistory.getValue('QUALITY', index) ?? 0
    let height = ownHeight ? mapHistory.getValue('HEIGHT', index) : null
    let timeMs = utc ?? timestamp + (anchor ?? 0)
    let label: string | undefined
    if (!ownHeight) {
      const source = statusHistory ?? positionHistory
      const match = atTimestamp(source, timestamp)
      if (match >= 0) {
        const field = statusHistory ? 'ALTITUDE' : 'HEIGHT'
        if (source.fields.includes(field)) height = source.getValue(field, match)
        const date = source.fields.includes('DATE') ? source.getValue('DATE', match) : null
        if (utc === null && date !== null) {
          timeMs = date * MS_PER_DAY + Date.parse(`1970-01-01T${mapHistory.formatTime(index)}Z`)
          label = timeLabel(timeMs, true, false)
        }
      }
    }
    points.push({
      timeMs,
      timeLabel:
        label ??
        (utc !== null || anchor !== null ? timeLabel(timeMs, true) : mapHistory.formatTime(index)),
      latitude,
      longitude,
      height,
      quality,
    })
  }
  return points
}

export interface TrackDifferenceStats {
  count: number
  meanEast: number
  meanNorth: number
  meanUp: number | null
  rmsEast: number
  rmsNorth: number
  rmsUp: number | null
  rmsHorizontal: number
  stdUp: number | null
  maxHorizontal: number
}

/** Express a time of day on the day nearest the supplied clock. */
function dayOffset(timeMs: number, nearTimeMs: number): number {
  return Math.round((nearTimeMs - timeMs) / MS_PER_DAY) * MS_PER_DAY
}

function timeLabel(timeMs: number, dated: boolean, utc = dated): string {
  const iso = new Date(Math.round(timeMs)).toISOString()
  const clock = iso.slice(11, 23)
  return dated ? `${iso.slice(0, 10)} ${clock}${utc ? ' UTC' : ''}` : clock
}

function parseNmeaTrack(text: string): TrackEpoch[] {
  const calendar = new NmeaCalendar()
  const points: TrackEpoch[] = []
  let previousGga = false
  let dated = false
  for (const sentence of new NmeaStreamParser().push(text)) {
    if (!/^\$[A-Z0-9]{2}(GGA|RMC|ZDA),/.test(sentence) || !validateNmeaChecksum(sentence)) continue
    const fields = sentence.slice(0, sentence.indexOf('*')).split(',')
    const clock = nmeaClockMs(fields[1])
    if (clock === null) continue
    const isGga = fields[0].endsWith('GGA')
    const isZda = fields[0].endsWith('ZDA')
    const day = isGga ? null : isZda ? zdaDateMs(fields) : nmeaDateMs(fields[9])
    if (isZda && day === null) continue
    const { timeMs } = calendar.advance(clock, day)
    if (day !== null && !dated) {
      // An RMC can arrive after one or more GGA packets, including across midnight.
      if (points.length) {
        const offset = dayOffset(points[points.length - 1].timeMs, timeMs)
        for (const point of points) {
          point.timeMs += offset
          point.timeLabel = timeLabel(point.timeMs, true)
        }
      }
      dated = true
    }
    if (isZda) continue
    const fix = isGga ? ggaFix(fields) : null
    const coords = isGga ? fix?.coords : nmeaCoordinates(fields, 3)
    const quality = fix?.quality ?? rmcModeToQuality(fields[2], fields[12])
    if (!coords || !quality) continue
    const speed = isGga ? null : nmeaNumber(fields[7])
    const speedKmh = speed === null ? null : speed * 1.852
    const previous = points.at(-1)
    if (previous && previous.timeMs === timeMs) {
      if (speedKmh !== null) previous.speedKmh = speedKmh
      if (previousGga && !isGga) continue
      Object.assign(previous, coords, { quality, height: fix?.height ?? null })
    } else {
      points.push({
        timeMs,
        timeLabel: timeLabel(timeMs, dated),
        ...coords,
        height: fix?.height ?? null,
        quality,
        speedKmh,
      })
    }
    previousGga = isGga
  }
  return points
}

function parseRtkTrack(text: string): TrackEpoch[] {
  const parser = new RtkSolutionParser()
  const points: TrackEpoch[] = []
  for (const line of text.split(/\r?\n/)) {
    const solution = parser.addLine(line)
    if (
      !solution ||
      solution.quality === 0 ||
      (!rtkQualityToGnssQuality(solution.quality) && !solution.movingBase) ||
      Math.abs(solution.latitude) > 90 ||
      Math.abs(solution.longitude) > 180
    ) {
      continue
    }
    const timeMs = rtkSolutionUtcTimeMs(solution)
    if (timeMs === null) continue
    points.push({
      timeMs,
      timeLabel: solution.timeSystem ? timeLabel(timeMs, true) : solution.time,
      latitude: solution.latitude,
      longitude: solution.longitude,
      height: solution.height,
      quality: rtkQualityToGnssQuality(solution.quality),
    })
  }
  return points
}

/** Parse comparison files without publishing anything to the global GNSS store. */
export function parseTrackFile(text: string): ParsedTrackFile | null {
  const format = detectGnssTextParser(text)
  if (!format) return null
  return {
    format,
    points: format === 'nmea' ? parseNmeaTrack(text) : parseRtkTrack(text),
  }
}

export function trackProjector(origin: TrackEpoch) {
  const frame = createLocalFrame(origin)
  return (point: TrackEpoch): EnuTrackEpoch => {
    const [east, north, up] = frame.project(point)
    return { ...point, east, north, up }
  }
}

function ascending(points: EnuTrackEpoch[]): EnuTrackEpoch[] {
  return points.sort((a, b) => a.timeMs - b.timeMs)
}

function projectReference(
  firstA: TrackEpoch | undefined,
  input: readonly TrackEpoch[],
  project: ReturnType<typeof trackProjector>,
) {
  const firstB = input[0]
  const offset =
    firstA && firstB && (firstA.timeMs < MS_PER_DAY || firstB.timeMs < MS_PER_DAY)
      ? dayOffset(firstB.timeMs, firstA.timeMs)
      : 0
  return ascending(
    input.map((point) => {
      if (!offset || !firstA) return project(point)
      const timeMs = point.timeMs + offset
      return project({
        ...point,
        timeMs,
        timeLabel: timeLabel(timeMs, firstA.timeMs >= MS_PER_DAY),
      })
    }),
  )
}

function appendMatches(
  { trackA, trackB, differences }: TrackComparison,
  indexA: number,
  indexB: number,
  toleranceMs: number,
) {
  while (indexA < trackA.length && indexB < trackB.length) {
    const a = trackA[indexA]
    const b = trackB[indexB]
    const delta = a.timeMs - b.timeMs
    if (delta < -toleranceMs) {
      indexA += 1
      continue
    }
    if (delta > toleranceMs) {
      indexB += 1
      continue
    }
    differences.push({
      mainIndex: indexA,
      referenceIndex: indexB,
      timeMs: a.timeMs,
      timeLabel: a.timeLabel,
      east: a.east - b.east,
      north: a.north - b.north,
      up: a.height === null || b.height === null ? null : a.up - b.up,
      quality: Math.max(a.quality, b.quality),
    })
    indexA++
    indexB++
  }
  return indexB
}

/** Both inputs are immutable prefixes. Replace the array to reset or correct an epoch.
 * References are file snapshots and share a single growing ENU projection of the main track. */
export class TrackComparisonIndex {
  private source?: readonly TrackEpoch[]
  private origin?: TrackEpoch
  private trackA: EnuTrackEpoch[] = []
  private references = new WeakMap<
    readonly TrackEpoch[],
    { trackB: EnuTrackEpoch[]; differences: TrackDifference[]; a: number; b: number }
  >()
  private project?: ReturnType<typeof trackProjector>

  constructor(private readonly toleranceMs = TRACK_TIME_TOLERANCE_MS) {}

  clear() {
    this.source = undefined
    this.origin = undefined
    this.project = undefined
    this.trackA = []
    this.references = new WeakMap()
  }

  compare(
    inputA: readonly TrackEpoch[],
    inputB: readonly TrackEpoch[],
    origin = inputA[0] ?? inputB[0],
  ): TrackComparison | null {
    if (!origin) return null
    if (
      this.source !== inputA ||
      this.origin !== origin ||
      inputA.length < this.trackA.length ||
      !this.project
    ) {
      this.clear()
      this.source = inputA
      this.origin = origin
      this.project = trackProjector(origin)
      this.trackA = ascending(inputA.map(this.project))
    } else if (inputA.length > this.trackA.length) {
      const tail = inputA.slice(this.trackA.length).map(this.project)
      if (tail.some((p, i) => p.timeMs < (i ? tail[i - 1] : this.trackA.at(-1)!)?.timeMs)) {
        this.trackA = ascending(this.trackA.concat(tail))
        this.references = new WeakMap()
      } else {
        for (const point of tail) this.trackA.push(point)
      }
    }
    let entry = this.references.get(inputB)
    if (!entry) {
      entry = {
        trackB: projectReference(inputA[0], inputB, this.project),
        differences: [],
        a: 0,
        b: 0,
      }
      this.references.set(inputB, entry)
    }
    const result = { trackA: this.trackA, trackB: entry.trackB, differences: entry.differences }
    entry.b = appendMatches(result, entry.a, entry.b, this.toleranceMs)
    entry.a = this.trackA.length
    return result
  }
}

export function compareTracks(
  inputA: readonly TrackEpoch[],
  inputB: readonly TrackEpoch[],
  toleranceMs = TRACK_TIME_TOLERANCE_MS,
  originOverride?: TrackEpoch,
) {
  return new TrackComparisonIndex(toleranceMs).compare(inputA, inputB, originOverride)
}

export function projectedSpeed(points: readonly EnuTrackEpoch[], index: number): number | null {
  const point = points[index]
  if (point.speedKmh != null && Number.isFinite(point.speedKmh)) return point.speedKmh
  const previous = points[index - 1]
  if (!previous || previous.timeMs >= point.timeMs) return null
  return (
    (Math.hypot(point.east - previous.east, point.north - previous.north) * 3600) /
    (point.timeMs - previous.timeMs)
  )
}

export function trackSpeedKmh(points: readonly TrackEpoch[]): Array<number | null> {
  if (!points.length) return []
  const positions = points.map(trackProjector(points[0]))
  return positions.map((_, index) => projectedSpeed(positions, index))
}

export function toDeviationPoints(
  points: readonly { east: number; north: number; quality: number }[],
): Array<[number, number, number]> {
  return points.map((point) => [point.east, point.north, point.quality])
}

export function computeTrackDifferenceStats(
  differences: readonly TrackDifference[],
): TrackDifferenceStats | null {
  if (differences.length === 0) return null
  let east = 0
  let north = 0
  let up = 0
  let squaredEast = 0
  let squaredNorth = 0
  let squaredUp = 0
  let verticalCount = 0
  let maxHorizontal = 0
  for (const difference of differences) {
    east += difference.east
    north += difference.north
    squaredEast += difference.east * difference.east
    squaredNorth += difference.north * difference.north
    if (difference.up !== null) {
      up += difference.up
      squaredUp += difference.up * difference.up
      verticalCount += 1
    }
    maxHorizontal = Math.max(maxHorizontal, Math.hypot(difference.east, difference.north))
  }
  const count = differences.length
  return {
    count,
    meanEast: east / count,
    meanNorth: north / count,
    meanUp: verticalCount > 0 ? up / verticalCount : null,
    rmsEast: Math.sqrt(squaredEast / count),
    rmsNorth: Math.sqrt(squaredNorth / count),
    rmsUp: verticalCount > 0 ? Math.sqrt(squaredUp / verticalCount) : null,
    rmsHorizontal: Math.sqrt((squaredEast + squaredNorth) / count),
    stdUp:
      verticalCount > 0
        ? Math.sqrt(Math.max(0, squaredUp / verticalCount - (up / verticalCount) ** 2))
        : null,
    maxHorizontal,
  }
}
