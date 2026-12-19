import { TextLines } from '@/core/data/TextLines'
import { ref, shallowRef, triggerRef, computed } from 'vue'
import { parseGsvFrame, parseGsaFrame, satelliteSystems } from '@/core/gnss/SatelliteSentences'
import { nmeaSatelliteNumber, SYS } from 'open-gnss-wasm/signals.js'
import type { SppSatellite } from 'open-gnss-wasm'
import { useGnssStore } from '@/stores/gnss'
import { FixSummary } from '@/core/gnss/FixSummary'
import { createLocalFrame } from '@/core/gnss/LocalFrame'
import {
  calendarLabel,
  ggaFix,
  NmeaCalendar,
  nmeaClockMs,
  nmeaCoordinates,
  nmeaDateMs,
  zdaDateMs,
  nmeaNumber,
  rmcModeToQuality,
  rtkQualityToGnssQuality,
} from '@/core/gnss/NmeaFix'
import { NmeaStreamParser, validateNmeaChecksum } from '@/core/data/NmeaStreamParser'
import { SatelliteEpochAssembler } from '@/core/gnss/SatelliteEpochAssembler'
import { SatelliteEpochStore } from '@/core/gnss/SatelliteEpochStore'
import { NumericEpochStore } from '@/core/gnss/NumericEpochStore'
import { recordingClockDifference } from '@/core/gnss/EpochSelection'
import {
  SatelliteDetailEpochStore,
  type SatelliteDetailSample,
} from '@/core/gnss/SatelliteDetailEpochStore'
import type { SppObservations } from '@/core/gnss/RtcmSppSession'
import { SnrHistoryStore } from '@/core/gnss/SnrHistoryStore'
import {
  RtkSolutionParser,
  rtkSolutionUtcTimeMs,
  type RtkSolution,
} from '@/core/gnsslib/RtkSolution'
import { t } from '@/i18n'
import { createGnssAttitude } from './useGnssAttitude'

// Keep object-heavy legacy histories bounded; reuse the same count as a roughly
// one-point-per-second map budget for a 12 h, 10 Hz file.
const MAX_NMEA_DATA = 12 * 3600
const HISTORY_TRIM_SIZE = 3600
const SATELLITE_TTL_MS = 3000

let fixes = new FixSummary()
const nmeaData = shallowRef<NmeaData[]>([])
const ggaData = shallowRef<GgaData[]>([])
const deviationPoints = shallowRef<Array<[number, number, number]>>([])
const mapTrackPoints = shallowRef<Array<[number, number, number]>>([])
const satelliteSnrData = shallowRef<SatelliteDetailSample[]>([])
const hasGsvData = ref(false)
const satelliteCountSource = ref<'gga' | 'rtklib-pos'>('gga')
const satelliteEpochHistory = shallowRef(new SatelliteEpochStore())
const satelliteCountEpochHistory = shallowRef(new NumericEpochStore(['SATS_USED', 'QUALITY']))
const satelliteDetailEpochHistory = new SatelliteDetailEpochStore()
const satelliteDetailEpochIndex = ref(-1)
const snrHistoryStartIndex = ref(0)
const snrHistory = shallowRef(new SnrHistoryStore())
const positionEpochHistory = shallowRef(new NumericEpochStore(['E', 'N', 'U', 'QUALITY']))
const attitude = createGnssAttitude(() => ({
  counts: satelliteCountEpochHistory.value,
  positions: statusEpochHistory.value,
  heightField: 'ALTITUDE',
}))
const speedEpochHistory = shallowRef(new NumericEpochStore(['SPEED', 'QUALITY']))
const mapPositionEpochHistory = new NumericEpochStore(
  ['LONGITUDE', 'LATITUDE', 'QUALITY', 'UTC_TIME', 'HEIGHT'],
  { valuePrecision: 'float64' },
)
const statusEpochHistory = shallowRef(
  new NumericEpochStore(
    [
      'DATE',
      'QUALITY',
      'LONGITUDE',
      'LATITUDE',
      'ALTITUDE',
      'ALTITUDE_MSL',
      'VELOCITY',
      'PDOP',
      'HDOP',
      'SATS_USED',
      'SATS_VISIBLE',
      'TWO_D_ACC',
      'THREE_D_ACC',
    ],
    { valuePrecision: 'float64' },
  ),
)
const latestSatelliteData = new Map<string, SatelliteDetailSample>()
const pendingSatelliteDetails = new Map<string, SatelliteDetailSample>()
const pendingUsedSatellites = new Set<string>()
const pendingUnscopedUsedPrns = new Set<number>()
let latestUsedSatellites = new Set<string>()
let pendingGsa = false
const satelliteEpochAssembler = new SatelliteEpochAssembler()
const calendar = new NmeaCalendar()
const parseErrors = ref({ checksum: 0, malformed: 0, dropped: 0 })
let frame: ReturnType<typeof createLocalFrame> | null = null
let batchDepth = 0
let nmeaDataDirty = false
let ggaDataDirty = false
let deviationPointsDirty = false
let mapTrackPointsDirty = false
let satelliteDataDirty = false
let satelliteEpochHistoryDirty = false
let satelliteCountEpochHistoryDirty = false
let snrHistoryDirty = false
let positionEpochHistoryDirty = false
let speedEpochHistoryDirty = false
let statusEpochHistoryDirty = false
let firstAltitude: number | null = null
let pendingGgaEpochTime = ''
let latestSpeedEpochTime = ''
let latestSpeedKmh: number | null = null
let latestSpeedQuality = 0
type MapTrackSource = 'GGA' | 'RMC'
let lastMapTrackEpochTime = ''
let lastMapTrackSource: MapTrackSource | null = null

function trimHistory<T>(records: T[]): void {
  if (records.length > MAX_NMEA_DATA) {
    records.splice(
      0,
      Math.min(HISTORY_TRIM_SIZE, records.length - MAX_NMEA_DATA + HISTORY_TRIM_SIZE),
    )
  }
}

function publishPendingData(): void {
  if (batchDepth > 0) return
  attitude.publish()

  if (nmeaDataDirty) {
    nmeaDataDirty = false
    triggerRef(nmeaData)
  }
  if (ggaDataDirty) {
    ggaDataDirty = false
    triggerRef(ggaData)
  }
  if (deviationPointsDirty) {
    deviationPointsDirty = false
    triggerRef(deviationPoints)
  }
  if (mapTrackPointsDirty) {
    mapTrackPointsDirty = false
    triggerRef(mapTrackPoints)
  }
  if (satelliteDataDirty) {
    satelliteDataDirty = false
    const cutoff = Date.now() - SATELLITE_TTL_MS
    for (const [key, item] of latestSatelliteData) {
      if (Date.parse(item.timestamp) <= cutoff) latestSatelliteData.delete(key)
    }
    satelliteSnrData.value = [...latestSatelliteData.values()]
  }
  if (satelliteEpochHistoryDirty) {
    satelliteEpochHistoryDirty = false
    triggerRef(satelliteEpochHistory)
  }
  if (satelliteCountEpochHistoryDirty) {
    satelliteCountEpochHistoryDirty = false
    triggerRef(satelliteCountEpochHistory)
  }
  if (snrHistoryDirty) {
    snrHistoryDirty = false
    triggerRef(snrHistory)
  }
  if (positionEpochHistoryDirty) {
    positionEpochHistoryDirty = false
    triggerRef(positionEpochHistory)
  }
  if (speedEpochHistoryDirty) {
    speedEpochHistoryDirty = false
    triggerRef(speedEpochHistory)
  }
  if (statusEpochHistoryDirty) {
    statusEpochHistoryDirty = false
    triggerRef(statusEpochHistory)
  }
}

function runInBatch<T>(callback: () => T): T {
  batchDepth += 1
  try {
    return callback()
  } finally {
    batchDepth -= 1
    publishPendingData()
  }
}

// A file import can contain millions of individual status writes. Commit the
// final status once and keep all intermediate numeric epochs for replay.
type ReceiverStatus = Pick<ReturnType<typeof useGnssStore>, 'status'>
let importStatus: ReceiverStatus | undefined
let importing = false
function receiverStatus(): ReceiverStatus {
  if (!importing) return useGnssStore()
  return (importStatus ??= { status: { ...useGnssStore().status } })
}

function beginBulkImport(): void {
  importing = true
  batchDepth += 1
}

function endBulkImport(): void {
  if (batchDepth === 0) return
  batchDepth -= 1
  if (batchDepth === 0) {
    importing = false
    const snapshot = importStatus
    importStatus = undefined
    if (snapshot) {
      snapshot.status.fixMode = numberToQuality(snapshot.status.quality)
      Object.assign(useGnssStore().status, snapshot.status)
    }
  }
  publishPendingData()
}

function addNmeaData(data: NmeaData) {
  fixes.add(data)
  nmeaData.value.push(data)
  trimHistory(nmeaData.value)
  nmeaDataDirty = true
  if (data.enuE !== null && data.enuN !== null) {
    deviationPoints.value.push([Number(data.enuE), Number(data.enuN), Number(data.quality ?? 0)])
    trimHistory(deviationPoints.value)
    deviationPointsDirty = true
  }
  if (data.longitude !== null && data.latitude !== null) {
    upsertMapTrackPoint(
      Number(data.longitude),
      Number(data.latitude),
      Number(data.quality ?? 0),
      pendingGgaEpochTime,
      'GGA',
    )
  }
  publishPendingData()
}

// RMC-only streams still produce a map track, but when RMC and GGA describe the
// same epoch the GGA sample is authoritative because it carries the solution quality
// used by GNSS Deviation. Coalescing the pair also prevents a zero-length GGA segment
// from leaving every visible inter-epoch segment colored as an RMC single fix.
function upsertMapTrackPoint(
  longitude: number,
  latitude: number,
  quality: number,
  epochTime: string,
  source: MapTrackSource,
): boolean {
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) return false
  if (longitude === 0 && latitude === 0) return false
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return false

  const point: [number, number, number] = [Number(longitude), Number(latitude), Number(quality)]
  const lastIndex = mapTrackPoints.value.length - 1
  const matchesLastEpoch =
    epochTime.length > 0 && epochTime === lastMapTrackEpochTime && lastIndex >= 0

  if (matchesLastEpoch && source !== lastMapTrackSource) {
    if (source === 'RMC') return false
    mapTrackPoints.value[lastIndex] = point
  } else {
    mapTrackPoints.value.push(point)
    trimHistory(mapTrackPoints.value)
  }

  lastMapTrackEpochTime = epochTime
  lastMapTrackSource = source
  mapTrackPointsDirty = true
  return true
}

function rebuildMapTrackFromPositionHistory(maxPoints = MAX_NMEA_DATA): void {
  const history = mapPositionEpochHistory
  const sourceLength = history.length
  const lastIndex = sourceLength - 1
  const pointBudget = Math.max(2, Math.floor(maxPoints))
  const stride = Math.max(
    1,
    Math.ceil(Math.max(0, sourceLength - 1) / Math.max(1, pointBudget - 1)),
  )
  const points: Array<[number, number, number]> = []

  const appendIndex = (index: number) => {
    const longitude = history.getValue('LONGITUDE', index)
    const latitude = history.getValue('LATITUDE', index)
    if (
      longitude === null ||
      latitude === null ||
      (longitude === 0 && latitude === 0) ||
      Math.abs(longitude) > 180 ||
      Math.abs(latitude) > 90
    ) {
      return
    }
    const quality = history.getValue('QUALITY', index) ?? 0
    const previous = points[points.length - 1]
    if (previous && previous[0] === longitude && previous[1] === latitude) return
    points.push([longitude, latitude, quality])
  }

  for (let index = 0; index <= lastIndex; index += stride) appendIndex(index)
  if (lastIndex >= 0 && lastIndex % stride !== 0) {
    appendIndex(lastIndex)
  }

  mapTrackPoints.value = points
  lastMapTrackEpochTime = ''
  lastMapTrackSource = null
  mapTrackPointsDirty = true
  publishPendingData()
}

function appendMapPositionEpoch(
  time: string,
  longitude: number,
  latitude: number,
  quality: number,
  utcTimeMs?: number | null,
  height?: number | null,
): void {
  if (!time || !isFinite(longitude) || !isFinite(latitude)) return
  mapPositionEpochHistory.append(
    time,
    {
      LONGITUDE: longitude,
      LATITUDE: latitude,
      QUALITY: quality,
      UTC_TIME: utcTimeMs,
      HEIGHT: height,
    },
    { replaceLast: true },
  )
}

function rebuildDeviationFromPositionHistory(maxPoints = MAX_NMEA_DATA): void {
  const history = positionEpochHistory.value
  const sourceLength = history.length
  const lastIndex = sourceLength - 1
  const pointBudget = Math.max(2, Math.floor(maxPoints))
  const selectedIndices = new Set<number>()

  if (sourceLength <= pointBudget) {
    for (let index = 0; index <= lastIndex; index += 1) selectedIndices.add(index)
  } else {
    const fieldBudget = Math.max(2, Math.floor(pointBudget / 2))
    for (const field of ['E', 'N']) {
      const series = history.extractSeries(field, 0, lastIndex, fieldBudget)
      for (let offset = 0; offset < series.points.length; offset += 2) {
        selectedIndices.add(series.points[offset])
      }
    }
    selectedIndices.add(0)
    selectedIndices.add(lastIndex)
  }

  const points: Array<[number, number, number]> = []
  for (const index of [...selectedIndices].sort((a, b) => a - b)) {
    const east = history.getValue('E', index)
    const north = history.getValue('N', index)
    if (east !== null && north !== null)
      points.push([east, north, history.getValue('QUALITY', index) ?? 0])
  }
  deviationPoints.value = points
  deviationPointsDirty = true
  publishPendingData()
}

function appendPositionEpoch(data: NmeaData, localUp?: number): void {
  if (!pendingGgaEpochTime || data.enuE === null || data.enuN === null) return
  if (firstAltitude === null && data.altitude !== null) {
    firstAltitude = Number(data.altitude)
  }
  const up =
    data.altitude !== null && firstAltitude !== null ? Number(data.altitude) - firstAltitude : null
  positionEpochHistory.value.append(pendingGgaEpochTime, {
    E: Number(data.enuE),
    N: Number(data.enuN),
    U: localUp ?? up,
    QUALITY: Number(data.quality ?? 0),
  })
  positionEpochHistoryDirty = true
}

function appendSpeedEpoch(
  time: string,
  speedKmh: number,
  quality: number,
  replaceLast = false,
): void {
  if (!time || !Number.isFinite(speedKmh)) return
  latestSpeedEpochTime = time
  latestSpeedKmh = speedKmh
  latestSpeedQuality = quality
  speedEpochHistory.value.append(time, { SPEED: speedKmh, QUALITY: quality }, { replaceLast })
  speedEpochHistoryDirty = true
}

function finiteStatusValue(value: unknown): number | null {
  if (value == null || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function appendStatusEpoch(time: string, replaceLast = true): void {
  if (!time) return
  const status = (importStatus ?? useGnssStore()).status
  const dateMatch = status.utcTime.match(/^(\d{4})\/(\d{2})\/(\d{2})/)
  const date = dateMatch
    ? Math.floor(
        Date.UTC(Number(dateMatch[1]), Number(dateMatch[2]) - 1, Number(dateMatch[3])) / 86_400_000,
      )
    : null
  statusEpochHistory.value.append(
    time,
    {
      DATE: date,
      QUALITY: finiteStatusValue(status.quality),
      LONGITUDE: finiteStatusValue(status.longitude),
      LATITUDE: finiteStatusValue(status.latitude),
      ALTITUDE: finiteStatusValue(status.altitude),
      ALTITUDE_MSL: finiteStatusValue(status.altitudeMsl),
      VELOCITY: finiteStatusValue(status.velocity),
      PDOP: finiteStatusValue(status.PDOP),
      HDOP: finiteStatusValue(status.HDOP),
      SATS_USED: finiteStatusValue(status.satsUsed),
      SATS_VISIBLE: finiteStatusValue(status.satsVisible),
      TWO_D_ACC: finiteStatusValue(status.twoDAcc),
      THREE_D_ACC: finiteStatusValue(status.threeDAcc),
    },
    { replaceLast },
  )
  statusEpochHistoryDirty = true
}

function applyStatusEpoch(index: number): void {
  const history = statusEpochHistory.value
  if (index < 0 || index >= history.length) return
  const status = useGnssStore().status
  const value = (field: string) => history.getValue(field, index)
  const text = (field: string) => {
    const fieldValue = value(field)
    return fieldValue === null ? '' : String(fieldValue)
  }
  const fixed = (field: string, digits: number) => {
    const fieldValue = value(field)
    return fieldValue === null ? '' : fieldValue.toFixed(digits)
  }
  const quality = value('QUALITY') ?? 0
  const date = value('DATE')
  const dateValue = date === null ? null : new Date(Math.trunc(date) * 86_400_000)
  const dateText = dateValue
    ? `${dateValue.getUTCFullYear()}/${String(dateValue.getUTCMonth() + 1).padStart(2, '0')}/${String(dateValue.getUTCDate()).padStart(2, '0')} `
    : ''

  status.utcTime = `${dateText}${history.formatTime(index)}`
  status.quality = quality
  status.fixMode = numberToQuality(quality)
  status.longitude = value('LONGITUDE') ?? ''
  status.latitude = value('LATITUDE') ?? ''
  status.altitude = value('ALTITUDE') ?? ''
  status.altitudeMsl = value('ALTITUDE_MSL') ?? ''
  status.velocity = fixed('VELOCITY', 2)
  status.PDOP = text('PDOP')
  status.HDOP = text('HDOP')
  status.satsUsed = text('SATS_USED')
  status.satsVisible = text('SATS_VISIBLE')
  status.twoDAcc = fixed('TWO_D_ACC', 2)
  status.threeDAcc = fixed('THREE_D_ACC', 2)
}

function relativeTimelineElapsed(
  history: { length: number; getTimestamp(index: number): number },
  elapsed: number,
): number {
  return history.length
    ? elapsed -
        recordingClockDifference(history.getTimestamp(0), statusEpochHistory.value.getTimestamp(0))
    : elapsed
}

function applyTimelineEpoch(index: number): void {
  applyStatusEpoch(index)
  const statusHistory = statusEpochHistory.value
  if (index < 0 || index >= statusHistory.length) return
  const elapsedMilliseconds = statusHistory.getElapsedTime(index)
  if (satelliteDetailEpochHistory.length === 0) return
  const satelliteIndex = satelliteDetailEpochHistory.findNearestElapsedTime(
    relativeTimelineElapsed(satelliteDetailEpochHistory, elapsedMilliseconds),
  )
  if (satelliteIndex >= 0) {
    satelliteDetailEpochIndex.value = satelliteIndex
    satelliteSnrData.value = satelliteDetailEpochHistory.getSnapshot(satelliteIndex)
  }
}

function addGgaData(data: GgaData) {
  currentGgaData.value = data
  ggaData.value.push(data)
  trimHistory(ggaData.value)
  ggaDataDirty = true
  publishPendingData()
}

function addSatelliteSnrData(data: SatelliteDetailSample) {
  const key = `${data.constellation}-${data.prn}`
  const previous = pendingSatelliteDetails.get(key)
  if (!previous && !data.signals && !latestUsedSatellites.has(key)) {
    latestSatelliteData.set(key, data)
    pendingSatelliteDetails.set(key, data)
    satelliteDataDirty = true
    return
  }
  let readings = previous?.signals
  if (data.signals) {
    const signals = new Map((readings ?? []).map((signal) => [signal.id, signal]))
    for (const signal of data.signals) signals.set(signal.id, signal)
    readings = [...signals.values()]
  }
  const previousAngles =
    data.positionKnown === false && previous && previous.positionKnown !== false
      ? { elevation: previous.elevation, azimuth: previous.azimuth, positionKnown: true }
      : {}
  const item = {
    ...data,
    ...previousAngles,
    ...(readings?.length
      ? { signals: readings, snr: Math.max(data.snr, ...readings.map(({ snr }) => snr)) }
      : {}),
    ...(latestUsedSatellites.has(key) ? { usedInFix: true } : {}),
  }
  latestSatelliteData.set(key, item)
  pendingSatelliteDetails.set(key, item)
  satelliteDataDirty = true
  publishPendingData()
}

function applySppObservations(observations: readonly SppSatellite[]): void {
  const timestamp = new Date().toISOString()
  const details: SatelliteDetailSample[] = []
  latestSatelliteData.clear()
  pendingSatelliteDetails.clear()
  latestUsedSatellites.clear()
  for (const satellite of observations) {
    const { sys, prn, used, elevation, azimuth, positionKnown } = satellite
    const constellation = satelliteSystems[sys] ?? 'OTHER'
    const satelliteNumber = sys === SYS.GLO ? prn : nmeaSatelliteNumber(sys, prn)
    const signals = satellite.signals.map(({ code, band, label, frequencyHz, snr }) => ({
      id: `rtcm:${code}`,
      code,
      band,
      label,
      frequencyHz,
      snr,
    }))
    const detail: SatelliteDetailSample = {
      constellation,
      prn: satelliteNumber,
      elevation,
      azimuth,
      positionKnown,
      timestamp,
      usedInFix: used,
      signals,
      snr: Math.max(0, ...signals.map(({ snr }) => snr)),
    }
    const key = `${constellation}-${satelliteNumber}`
    latestSatelliteData.set(key, detail)
    pendingSatelliteDetails.set(key, detail)
    if (used) latestUsedSatellites.add(key)
    details.push(detail)
  }
  satelliteEpochAssembler.clear()
  satelliteEpochAssembler.addGsv({
    source: 'rtcm3',
    totalMessages: 1,
    messageNumber: 1,
    satellites: details,
  })
  hasGsvData.value = true
  satelliteDataDirty = true
}

function commitSatelliteEpoch(rawGgaTime: string, observations?: readonly SppSatellite[]): void {
  if (observations) applySppObservations(observations)
  const sample = satelliteEpochAssembler.commit(rawGgaTime)
  satelliteEpochHistory.value.append(sample)
  if (sample.complete) receiverStatus().status.satsVisible = String(sample.total)
  if (pendingGsa && !observations) {
    latestUsedSatellites = new Set(pendingUsedSatellites)
    if (pendingUnscopedUsedPrns.size) {
      const unique = new Map<number, string | null>()
      for (const [key, sat] of pendingSatelliteDetails) {
        const prn = Number(sat.prn)
        if (pendingUnscopedUsedPrns.has(prn)) unique.set(prn, unique.has(prn) ? null : key)
      }
      for (const key of unique.values()) if (key) latestUsedSatellites.add(key)
    }
    for (const [key, satellite] of latestSatelliteData) {
      const usedInFix = latestUsedSatellites.has(key)
      if (Boolean(satellite.usedInFix) === usedInFix) continue
      const updated = { ...satellite, usedInFix }
      latestSatelliteData.set(key, updated)
      if (pendingSatelliteDetails.has(key)) pendingSatelliteDetails.set(key, updated)
      satelliteDataDirty = true
    }
  }
  const details =
    pendingSatelliteDetails.size > 0
      ? [...pendingSatelliteDetails.values()]
      : pendingGsa
        ? [...latestSatelliteData.values()]
        : undefined
  satelliteDetailEpochHistory.append(rawGgaTime, details)
  snrHistory.value.appendEpoch(rawGgaTime, details ?? [])
  pendingSatelliteDetails.clear()
  pendingUsedSatellites.clear()
  pendingUnscopedUsedPrns.clear()
  pendingGsa = false
  satelliteEpochHistoryDirty = true
  snrHistoryDirty = true
  publishPendingData()
}

function commitSatelliteCountEpoch(
  epochTime: string,
  rawSatellitesUsed: string | number | null,
  source: 'gga' | 'rtklib-pos',
  quality: number,
): void {
  if (!epochTime.trim()) return
  const hasValue = typeof rawSatellitesUsed === 'number' || !!rawSatellitesUsed?.trim()
  const parsed = hasValue ? Number(rawSatellitesUsed) : null
  const satellitesUsed =
    parsed !== null && Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : null
  satelliteCountSource.value = source
  satelliteCountEpochHistory.value.append(
    epochTime,
    { SATS_USED: satellitesUsed, QUALITY: quality },
    { replaceLast: true },
  )
  satelliteCountEpochHistoryDirty = true
}

function clearSatelliteCountHistory(): void {
  satelliteCountEpochHistoryDirty = false
  satelliteCountEpochHistory.value.clear()
  triggerRef(satelliteCountEpochHistory)
}

function clearSatelliteEpochHistory(): void {
  satelliteEpochAssembler.clear()
  satelliteEpochHistoryDirty = false
  satelliteEpochHistory.value.clear()
  triggerRef(satelliteEpochHistory)
  snrHistoryDirty = false
  snrHistory.value.clear()
  snrHistoryStartIndex.value = satelliteDetailEpochHistory.length
  triggerRef(snrHistory)
}

enum NmeaType {
  GGA = 'GGA',
  GLL = 'GLL',
  HDT = 'HDT',
  THS = 'THS',
  GSA = 'GSA',
  RMC = 'RMC',
  ZDA = 'ZDA',
  VTG = 'VTG',
  GSV = 'GSV',
  GST = 'GST',
  UNKNOWN = 'UNKNOWN',
}

// NMEA数据接口定义
interface NmeaData {
  time: string | null
  firstLatitude: number | null
  firstLongitude: number | null
  latitude: number | null
  longitude: number | null
  altitude: number | null
  enuE: number | null
  enuN: number | null
  speed: number | null
  course: number | null
  satellites: number | null
  selectedSatellites: string[] | null
  pdop: number | null
  hdop: number | null
  vdop: number | null
  status: 'A' | 'V' | null // A=有效, V=无效
  quality: number | null
  mode: string | null
  date: string | null
  raw: string
}

// GGA语句结构
interface GgaData {
  time: string
  latitude: number | null
  nsIndicator: string
  longitude: number | null
  ewIndicator: string
  quality: string
  satellites: string
  hdop: string
  altitude: string
  altitudeUnit: string
  geoidHeight: string
  geoidUnit: string
  dgpsAge: string
  dgpsStation: string
}

// RMC语句结构
interface RmcData {
  time: string
  status: string
  latitude: string
  nsIndicator: string
  longitude: string
  ewIndicator: string
  speed: string
  course: string
  date: string
  magneticVariation: string
  variationDirection: string
  mode: string
}

// VTG语句结构
interface VtgData {
  courseTrue: string
  referenceTrue: string
  courseMagnetic: string
  referenceMagnetic: string
  speedKnots: string
  unitKnots: string
  speedKmh: string
  unitKmh: string
  mode: string
}

// GST语句结构（定位误差统计）
interface GstData {
  time: string
  rms: string
  stdMajor: string
  stdMinor: string
  orient: string
  stdLat: string
  stdLon: string
  stdAlt: string
}

// 添加卫星SNR数据接口
const currentData = shallowRef<NmeaData>({
  time: null,
  firstLatitude: null,
  firstLongitude: null,
  latitude: null,
  longitude: null,
  altitude: null,
  enuE: null,
  enuN: null,
  speed: null,
  course: null,
  satellites: null,
  selectedSatellites: null,
  pdop: null,
  hdop: null,
  vdop: null,
  status: null,
  quality: null,
  mode: null,
  date: null,
  raw: '',
})

const currentGgaData = shallowRef<GgaData>({
  time: '',
  latitude: 0,
  nsIndicator: '',
  longitude: 0,
  ewIndicator: '',
  quality: '',
  satellites: '',
  hdop: '',
  altitude: '',
  altitudeUnit: '',
  geoidHeight: '',
  geoidUnit: '',
  dgpsAge: '',
  dgpsStation: '',
})

// 将latestPosition移到模块顶层
const latestPosition = computed(() => {
  // 从后往前遍历，找到第一个有效位置
  for (let i = nmeaData.value.length - 1; i >= 0; i--) {
    const data = nmeaData.value[i]
    if (data.latitude !== null && data.longitude !== null) {
      return data
    }
  }
  return null
})

const enableWindow = ref(false)

const latestGgaPosition = computed(() => {
  // 从后往前遍历，找到第一个有效位置
  for (let i = ggaData.value.length - 1; i >= 0; i--) {
    const data = ggaData.value[i]
    if (data.latitude !== null && data.longitude !== null) {
      return data
    }
  }
  return null
})

export function numberToQuality(num: number) {
  // 0：无效解；1：单点定位解；2：伪距差分；4：固定解；5：浮点解。
  switch (num) {
    case 0:
      return t('data.qualityInvalid')
    case 1:
      return t('data.qualitySingle')
    case 2:
      return t('data.qualityDgnss')
    case 4:
      return t('data.qualityFix')
    case 5:
      return t('data.qualityFloat')
    case 6:
      return t('data.qualityPpp')
    case 9:
      return t('data.qualityDr')
    default:
      return t('data.qualityUnknown')
  }
}

const streamParser = new NmeaStreamParser()
const rtkSolutionParser = new RtkSolutionParser()
const rtkSolutionBuffer = new TextLines()

export function useNmea() {
  // 计算属性：信号质量
  const signalQuality = computed(() => {
    if (!currentData.value.satellites || !currentData.value.hdop) return t('data.signalNone')
    if (currentData.value.satellites >= 8 && currentData.value.hdop <= 2)
      return t('data.signalExcellent')
    if (currentData.value.satellites >= 4 && currentData.value.hdop <= 5)
      return t('data.signalGood')
    return t('data.signalFair')
  })

  // 计算属性：定位状态
  const fixStatus = computed(() => {
    return currentData.value.status === 'A' ? t('data.fixPositioned') : t('data.fixNotPositioned')
  })

  // 解析GGA语句
  function parseGga(
    sentence: string,
    parts: string[],
    ms: number,
    observations?: readonly SppSatellite[],
  ): Partial<NmeaData> {
    const gnssStore = receiverStatus()

    const { utcTimeMs, timeMs } = calendar.advance(ms)
    const time = calendarLabel(timeMs, utcTimeMs !== null)
    const timeParts = calendarLabel(ms, false).replaceAll(':', '')
    const hasMatchingSpeed = latestSpeedEpochTime === timeParts && latestSpeedKmh !== null
    pendingGgaEpochTime = timeParts
    latestSpeedEpochTime = timeParts
    if (!hasMatchingSpeed) latestSpeedKmh = null
    const { coords, quality: ggaQuality, height, altitudeMsl, rawQuality } = ggaFix(parts)
    if (rawQuality && !coords) parseErrors.value.malformed++
    const latRes = coords?.latitude ?? null
    const lonRes = coords?.longitude ?? null

    const data: GgaData = {
      time: time,
      latitude: latRes,
      nsIndicator: parts[3],
      longitude: lonRes,
      ewIndicator: parts[5],
      quality: parts[6],
      satellites: parts[7],
      hdop: parts[8],
      altitude: parts[9],
      altitudeUnit: parts[10],
      geoidHeight: parts[11],
      geoidUnit: parts[12],
      dgpsAge: parts[13],
      dgpsStation: parts[14].split('*')[0],
    }

    // GSV blocks in the supported receiver stream precede their matching GGA.
    // Commit here so every GGA epoch gets one speed-independent satellite snapshot.
    commitSatelliteEpoch(parts[1], observations)
    commitSatelliteCountEpoch(timeParts, data.satellites, 'gga', ggaQuality)
    addGgaData(data)

    gnssStore.status.utcTime = data.time
    attitude.observeNmea(sentence, {
      time: timeParts,
      latitude: latRes,
      longitude: lonRes,
      altitude: coords ? height : null,
      quality: ggaQuality,
      satellites: data.satellites ? Number(data.satellites) : null,
    })
    if (!importing) gnssStore.status.fixMode = numberToQuality(ggaQuality)
    gnssStore.status.quality = ggaQuality
    // Keep the current fix and replay snapshots at the track's full precision.
    // Coordinate formatting belongs to the status view, not the stored position.
    gnssStore.status.longitude = lonRes ?? ''
    gnssStore.status.latitude = latRes ?? ''
    gnssStore.status.altitude = coords ? (height ?? '') : ''
    gnssStore.status.altitudeMsl = coords ? (altitudeMsl ?? '') : ''
    gnssStore.status.HDOP = data.hdop
    gnssStore.status.satsUsed = data.satellites
    if (coords)
      appendMapPositionEpoch(
        timeParts,
        coords.longitude,
        coords.latitude,
        ggaQuality,
        utcTimeMs,
        height,
      )
    if (hasMatchingSpeed && latestSpeedKmh !== null) {
      appendSpeedEpoch(timeParts, latestSpeedKmh, ggaQuality, true)
    } else {
      latestSpeedQuality = ggaQuality
    }
    appendStatusEpoch(timeParts)

    return {
      time: data.time,
      latitude: latRes,
      longitude: lonRes,
      altitude: coords ? height : null,
      satellites: nmeaNumber(data.satellites),
      hdop: nmeaNumber(data.hdop),
      status: coords ? 'A' : 'V',
      quality: ggaQuality,
      enuE: null,
      enuN: null,
      raw: sentence,
    }
  }

  function appendRtkSolution(solution: RtkSolution): void {
    const gnssStore = useGnssStore()
    const quality = rtkQualityToGnssQuality(solution.quality)
    commitSatelliteCountEpoch(solution.time, solution.satellites, 'rtklib-pos', quality)
    if (
      solution.quality === 0 ||
      (!quality && !solution.movingBase) ||
      !Number.isFinite(solution.latitude) ||
      !Number.isFinite(solution.longitude) ||
      !Number.isFinite(solution.height) ||
      Math.abs(solution.latitude) > 90 ||
      Math.abs(solution.longitude) > 180
    ) {
      fixes.add()
      gnssStore.resetStatus()
      gnssStore.status.utcTime = solution.time
      gnssStore.status.satsUsed = solution.satellites === null ? '' : String(solution.satellites)
      currentData.value = {
        ...currentData.value,
        time: solution.time,
        latitude: null,
        longitude: null,
        altitude: null,
        enuE: null,
        enuN: null,
        quality: 0,
        status: 'V',
        raw: solution.raw,
      }
      appendStatusEpoch(solution.time)
      return
    }
    frame ??= createLocalFrame(solution)
    const enuEN = attitude.appendSolution(solution, quality) ?? frame.project(solution)
    pendingGgaEpochTime = solution.time
    const data: NmeaData = {
      time: solution.time,
      firstLatitude: frame.origin.latitude,
      firstLongitude: frame.origin.longitude,
      latitude: solution.latitude,
      longitude: solution.longitude,
      altitude: solution.height,
      enuE: enuEN[0],
      enuN: enuEN[1],
      speed: null,
      course: null,
      satellites: solution.satellites,
      selectedSatellites: null,
      pdop: null,
      hdop: null,
      vdop: null,
      status: quality > 0 ? 'A' : 'V',
      quality,
      mode: null,
      date: solution.time.slice(0, 10),
      raw: solution.raw,
    }
    currentData.value = data
    appendPositionEpoch(data, enuEN[2])
    addNmeaData(data)

    gnssStore.status.utcTime = solution.time
    gnssStore.status.fixMode = numberToQuality(quality)
    gnssStore.status.quality = quality
    gnssStore.status.longitude = solution.longitude
    gnssStore.status.latitude = solution.latitude
    gnssStore.status.altitude = solution.height
    gnssStore.status.altitudeMsl = ''
    gnssStore.status.satsUsed = solution.satellites === null ? '' : String(solution.satellites)
    appendMapPositionEpoch(
      solution.time,
      solution.longitude,
      solution.latitude,
      quality,
      rtkSolutionUtcTimeMs(solution),
      solution.height,
    )
    appendStatusEpoch(solution.time)
  }

  function parseGsv(sentence: string) {
    const frame = parseGsvFrame(sentence)
    if (!frame) return
    hasGsvData.value = true
    for (const satellite of frame.satellites) addSatelliteSnrData(satellite)
    satelliteEpochAssembler.addGsv(frame)
    receiverStatus().status.satsVisible = frame.satellitesInView
  }

  /** A date following a GGA may revise the tail. Do not emit a second position. */
  function attachFixDate(clock: string, utcTimeMs: number) {
    const map = mapPositionEpochHistory
    const last = map.length - 1
    if (last < 0 || clock !== lastMapTrackEpochTime || map.getValue('UTC_TIME', last) === utcTimeMs)
      return
    const longitude = map.getValue('LONGITUDE', last)
    const latitude = map.getValue('LATITUDE', last)
    if (longitude === null || latitude === null) return
    appendMapPositionEpoch(
      clock,
      longitude,
      latitude,
      map.getValue('QUALITY', last) ?? 0,
      utcTimeMs,
      map.getValue('HEIGHT', last),
    )
    mapTrackPointsDirty = true
  }

  function parseRmc(sentence: string, parts: string[], ms: number): Partial<NmeaData> {
    const gnssStore = receiverStatus()

    const data: RmcData = {
      time: parts[1],
      status: parts[2],
      latitude: parts[3],
      nsIndicator: parts[4],
      longitude: parts[5],
      ewIndicator: parts[6],
      speed: parts[7],
      course: parts[8],
      date: parts[9],
      magneticVariation: parts[10],
      variationDirection: parts[11],
      mode: parts[12]?.split('*')[0] || '',
    }

    const day = nmeaDateMs(data.date)
    const { utcTimeMs, timeMs } = calendar.advance(ms, day)
    data.time = calendarLabel(ms, false).replaceAll(':', '')
    const time = calendarLabel(timeMs, utcTimeMs !== null)
    const speedKmh = (nmeaNumber(data.speed) ?? 0) * 1.852
    gnssStore.status.velocity = speedKmh.toFixed(2)
    gnssStore.status.utcTime = time
    const coords = nmeaCoordinates(parts, 3)
    const rmcQuality = coords ? rmcModeToQuality(data.status, data.mode) : 0
    const hasMatchingGga = lastMapTrackEpochTime === data.time && lastMapTrackSource === 'GGA'
    if (hasMatchingGga) {
      if (utcTimeMs !== null) attachFixDate(data.time, utcTimeMs)
    } else {
      gnssStore.status.quality = rmcQuality
      if (!importing) gnssStore.status.fixMode = numberToQuality(rmcQuality)
      gnssStore.status.altitude = ''
      gnssStore.status.altitudeMsl = ''
      gnssStore.status.longitude = coords && rmcQuality ? coords.longitude : ''
      gnssStore.status.latitude = coords && rmcQuality ? coords.latitude : ''
      if (coords && rmcQuality) {
        upsertMapTrackPoint(coords.longitude, coords.latitude, rmcQuality, data.time, 'RMC')
        appendMapPositionEpoch(data.time, coords.longitude, coords.latitude, rmcQuality, utcTimeMs)
      }
    }
    appendSpeedEpoch(
      data.time,
      speedKmh,
      hasMatchingGga ? gnssStore.status.quality : rmcQuality,
      true,
    )
    appendStatusEpoch(data.time)

    return {
      time,
      date: data.date,
      ...(!hasMatchingGga
        ? {
            latitude: coords && rmcQuality ? coords.latitude : null,
            longitude: coords && rmcQuality ? coords.longitude : null,
            altitude: null,
            enuE: null,
            enuN: null,
            quality: rmcQuality,
            status: rmcQuality ? ('A' as const) : ('V' as const),
          }
        : {}),
      speed: speedKmh,
      course: nmeaNumber(data.course),
      raw: sentence,
    }
  }

  // 解析VTG语句
  function parseVtg(sentence: string): Partial<NmeaData> {
    const gnssStore = receiverStatus()
    const parts = sentence.split(',')
    if (parts.length < 9) return {}

    const data: VtgData = {
      courseTrue: parts[1],
      referenceTrue: parts[2],
      courseMagnetic: parts[3],
      referenceMagnetic: parts[4],
      speedKnots: parts[5],
      unitKnots: parts[6],
      speedKmh: parts[7],
      unitKmh: parts[8],
      mode: parts[9]?.split('*')[0] || '',
    }

    const speedKmh = nmeaNumber(data.speedKmh)
    if (speedKmh !== null && data.mode !== 'N') {
      gnssStore.status.velocity = speedKmh.toFixed(2)
      appendSpeedEpoch(latestSpeedEpochTime, speedKmh, latestSpeedQuality, true)
      appendStatusEpoch(latestSpeedEpochTime)
    }

    return {
      speed: data.mode === 'N' ? null : speedKmh,
      course: nmeaNumber(data.courseTrue),
      raw: sentence,
    }
  }

  function parseGsa(sentence: string) {
    const frame = parseGsaFrame(sentence)
    if (!frame) return
    pendingGsa = true
    for (const identity of frame.used) {
      if (identity.constellation === 'UNKNOWN') pendingUnscopedUsedPrns.add(identity.prn)
      else pendingUsedSatellites.add(identity.constellation + '-' + identity.prn)
    }
    const { status } = receiverStatus()
    status.PDOP = frame.pdop
    status.HDOP = frame.hdop
  }

  // 解析GST语句（定位误差统计）
  function parseGst(sentence: string, parts: string[]): Partial<NmeaData> {
    const gnssStore = receiverStatus()

    const data: GstData = {
      time: parts[1],
      rms: parts[2],
      stdMajor: parts[3],
      stdMinor: parts[4],
      orient: parts[5],
      stdLat: parts[6],
      stdLon: parts[7],
      stdAlt: parts[8].split('*')[0],
    }

    const stdLat = parseFloat(data.stdLat) || 0
    const stdLon = parseFloat(data.stdLon) || 0
    const stdAlt = parseFloat(data.stdAlt) || 0

    const twoDAcc = Math.hypot(stdLat, stdLon)
    const threeDAcc = Math.hypot(stdLat, stdLon, stdAlt)

    gnssStore.status.twoDAcc = twoDAcc.toFixed(2)
    gnssStore.status.threeDAcc = threeDAcc.toFixed(2)
    appendStatusEpoch(data.time)

    return {
      raw: sentence,
    }
  }

  // 主解析函数
  function parseNmeaInternal(sentence: string, observations?: readonly SppSatellite[]): NmeaType {
    if (!sentence || !sentence.startsWith('$')) {
      // return { ...currentData.value, raw: sentence }
      return NmeaType.UNKNOWN
    }

    if (!validateNmeaChecksum(sentence)) {
      parseErrors.value.checksum++
      // return { ...currentData.value, raw: sentence }
      return NmeaType.UNKNOWN
    }

    let parsedData: Partial<NmeaData> = {}

    const type = sentence.slice(3, 6)
    let fields: string[] = []
    let clock: number | null = 0
    if (type === 'GGA' || type === 'RMC' || type === 'GST') {
      fields = sentence.slice(0, sentence.indexOf('*')).split(',')
      clock = nmeaClockMs(fields[1])
      if (clock === null || fields.length < (type === 'GGA' ? 15 : type === 'RMC' ? 12 : 9)) {
        parseErrors.value.malformed++
        return NmeaType.UNKNOWN
      }
    }
    if (type === 'ZDA') {
      const parts = sentence.slice(0, sentence.indexOf('*')).split(',')
      const day = zdaDateMs(parts)
      const ms = nmeaClockMs(parts[1])
      if (day === null || ms === null) {
        parseErrors.value.malformed++
        return NmeaType.UNKNOWN
      }
      const { timeMs } = calendar.advance(ms, day)
      const key = calendarLabel(ms, false).replaceAll(':', '')
      attachFixDate(key, timeMs)
      if (key === pendingGgaEpochTime) {
        const time = calendarLabel(timeMs, true)
        const { status } = receiverStatus()
        if (status.utcTime !== time) {
          status.utcTime = time
          currentData.value = { ...currentData.value, time }
          appendStatusEpoch(key)
        }
      }
      return NmeaType.ZDA
    }
    if (type === 'HDT' || type === 'THS') {
      attitude.observeNmea(sentence)
      return type === 'HDT' ? NmeaType.HDT : NmeaType.THS
    }
    if (type === 'GGA') {
      parsedData = parseGga(sentence, fields, clock, observations)
      const newData = {
        ...currentData.value,
        ...parsedData,
      }

      if (!newData.quality || newData.latitude === null || newData.longitude === null) {
        fixes.add()
        currentData.value = newData
        return NmeaType.GGA
      }
      const point = {
        latitude: newData.latitude,
        longitude: newData.longitude,
        height: newData.altitude,
      }
      frame ??= createLocalFrame(point)
      newData.firstLatitude = frame.origin.latitude
      newData.firstLongitude = frame.origin.longitude
      const [east, north, up] = frame.project(point)
      newData.enuE = east
      newData.enuN = north
      currentData.value = newData
      appendPositionEpoch(
        newData,
        point.height !== null && frame.origin.height !== null ? up : undefined,
      )
      addNmeaData(newData)

      return NmeaType.GGA
    } else if (type === 'RMC') {
      attitude.observeNmea(sentence)
      parsedData = parseRmc(sentence, fields, clock)
      currentData.value = {
        ...currentData.value,
        ...parsedData,
      }
      return NmeaType.RMC
    } else if (type === 'VTG') {
      parsedData = parseVtg(sentence)
      currentData.value = {
        ...currentData.value,
        ...parsedData,
      }
      return NmeaType.VTG
    } else if (type === 'GSV') {
      parseGsv(sentence)
      return NmeaType.GSV
    } else if (type === 'GSA') {
      parseGsa(sentence)
      return NmeaType.GSA
    } else if (type === 'GST') {
      parseGst(sentence, fields)
      return NmeaType.GST
    } else {
      return NmeaType.UNKNOWN
    }
  }

  function parseSingle(sentence: string, observations?: readonly SppSatellite[]): NmeaType {
    try {
      return parseNmeaInternal(sentence, observations)
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
      parseErrors.value.malformed++
      return NmeaType.UNKNOWN
    }
  }

  function parseNmea(sentence: string): NmeaType {
    return runInBatch(() => parseSingle(sentence.trim()))
  }

  /** Accept complete sentences. Return newly emitted, valid positions in input order. */
  function parseNmeaBatch(sentences: readonly string[]): NmeaData[] {
    return runInBatch(() => {
      const points: NmeaData[] = []
      for (const sentence of sentences) {
        if (parseSingle(sentence.trim()) === NmeaType.GGA && currentData.value.status === 'A')
          points.push(currentData.value)
      }
      return points
    })
  }

  function getStatistics() {
    return fixes.read()
  }

  // 清除数据
  function clearData() {
    importing = false
    importStatus = undefined
    batchDepth = 0
    nmeaDataDirty = false
    ggaDataDirty = false
    deviationPointsDirty = false
    mapTrackPointsDirty = false
    satelliteDataDirty = false
    satelliteEpochHistoryDirty = false
    satelliteCountEpochHistoryDirty = false
    positionEpochHistoryDirty = false
    speedEpochHistoryDirty = false
    statusEpochHistoryDirty = false
    frame = null
    parseErrors.value = { checksum: 0, malformed: 0, dropped: 0 }
    firstAltitude = null
    pendingGgaEpochTime = ''
    latestSpeedEpochTime = ''
    latestSpeedKmh = null
    latestSpeedQuality = 0
    lastMapTrackEpochTime = ''
    lastMapTrackSource = null
    latestSatelliteData.clear()
    pendingSatelliteDetails.clear()
    pendingUsedSatellites.clear()
    pendingUnscopedUsedPrns.clear()
    latestUsedSatellites.clear()
    pendingGsa = false
    hasGsvData.value = false
    satelliteCountSource.value = 'gga'
    satelliteEpochAssembler.clear()
    satelliteDetailEpochHistory.clear()
    satelliteDetailEpochIndex.value = -1
    snrHistoryStartIndex.value = 0
    calendar.reset()
    streamParser.clear()
    rtkSolutionParser.reset()
    attitude.clear()
    rtkSolutionBuffer.reset()
    fixes = new FixSummary()
    nmeaData.value = []
    ggaData.value = []
    deviationPoints.value = []
    mapTrackPoints.value = []
    satelliteSnrData.value = [] // 确保清除卫星数据
    satelliteEpochHistory.value.clear()
    triggerRef(satelliteEpochHistory)
    satelliteCountEpochHistory.value.clear()
    triggerRef(satelliteCountEpochHistory)
    snrHistoryDirty = false
    snrHistory.value.clear()
    triggerRef(snrHistory)
    positionEpochHistory.value.clear()
    triggerRef(positionEpochHistory)
    speedEpochHistory.value.clear()
    triggerRef(speedEpochHistory)
    mapPositionEpochHistory.clear()
    statusEpochHistory.value.clear()
    triggerRef(statusEpochHistory)
    currentData.value = {
      time: null,
      firstLatitude: null,
      firstLongitude: null,
      latitude: null,
      longitude: null,
      altitude: null,
      enuE: null,
      enuN: null,
      speed: null,
      course: null,
      satellites: null,
      selectedSatellites: null,
      pdop: null,
      hdop: null,
      vdop: null,
      status: null,
      quality: null,
      mode: null,
      date: null,
      raw: '',
    }
    currentGgaData.value = {
      time: '',
      latitude: 0,
      nsIndicator: '',
      longitude: 0,
      ewIndicator: '',
      quality: '',
      satellites: '',
      hdop: '',
      altitude: '',
      altitudeUnit: '',
      geoidHeight: '',
      geoidUnit: '',
      dgpsAge: '',
      dgpsStation: '',
    }
    // 文件或数据源切换后，不保留上一次的状态或地图位置。
    const gnssStore = useGnssStore()
    gnssStore.resetStatus()
    gnssStore.resetTrack()
  }

  // 添加处理原始数据的函数
  function processRawData(rawData: string, observations?: SppObservations): void {
    runInBatch(() => {
      let index = 0
      const dropped = streamParser.dropped
      for (const sentence of streamParser.push(rawData)) {
        const line = sentence.trim()
        const satellites = observations?.[index]
        const type = line.slice(3, 6)
        // The complete SPP epoch supplies these same observations at full precision.
        if (satellites && type === 'GSV') continue
        parseSingle(line, type === 'GGA' ? observations?.[index++] : undefined)
      }
      parseErrors.value.dropped += streamParser.dropped - dropped
    })
  }

  function processRtkLibPosData(rawData: string): void {
    if (!rawData) return
    const lines: string[] = []
    const dropped = rtkSolutionBuffer.dropped
    rtkSolutionBuffer.push(rawData, (line) => lines.push(line))
    parseErrors.value.dropped += rtkSolutionBuffer.dropped - dropped
    runInBatch(() => {
      for (const line of lines) {
        const solution = rtkSolutionParser.addLine(line)
        if (solution) {
          appendRtkSolution(solution)
          continue
        }
        const gap = rtkSolutionParser.lastGap
        if (!gap) continue
        const { time, movingBase } = gap
        fixes.add()
        attitude.appendGap(time, movingBase)
        commitSatelliteCountEpoch(time, movingBase.satellites, 'rtklib-pos', 0)
        positionEpochHistory.value.append(time, { QUALITY: 0 })
        positionEpochHistoryDirty = true
        mapPositionEpochHistory.append(time, { QUALITY: 0 })
        const store = useGnssStore()
        store.resetStatus()
        store.status.utcTime = time
        store.status.satsUsed = movingBase.satellites == null ? '' : String(movingBase.satellites)
        currentData.value = {
          ...currentData.value,
          time,
          latitude: null,
          longitude: null,
          altitude: null,
          enuE: null,
          enuN: null,
          satellites: movingBase.satellites,
          quality: 0,
          status: 'V',
          raw: line,
        }
        appendStatusEpoch(time)
      }
    })
  }

  // 添加清除缓冲区的函数
  function clearBuffer(resetParser = true): void {
    streamParser.clear()
    if (resetParser) rtkSolutionParser.reset()
    rtkSolutionBuffer.reset()
  }

  return {
    nmeaData,
    parseErrors,
    deviationPoints,
    mapTrackPoints,
    mapPositionEpochHistory,
    currentData,
    currentGgaData,
    latestPosition,
    latestGgaPosition,
    satelliteSnrData, // 添加卫星SNR数据
    hasGsvData,
    satelliteCountSource,
    satelliteEpochHistory,
    satelliteCountEpochHistory,
    satelliteDetailEpochHistory,
    satelliteDetailEpochIndex,
    snrHistoryStartIndex,
    snrHistory, // 逐星 SNR 滚动历史（实时面板逐星视图）
    positionEpochHistory,
    attitude,
    speedEpochHistory,
    statusEpochHistory,
    signalQuality,
    fixStatus,
    enableWindow,
    // toggleSlideWindow,
    parseNmea,
    parseNmeaBatch,
    beginBulkImport,
    endBulkImport,
    rebuildMapTrackFromPositionHistory,
    rebuildDeviationFromPositionHistory,
    getStatistics,
    clearData,
    applyStatusEpoch,
    applyTimelineEpoch,
    clearSatelliteEpochHistory,
    clearSatelliteCountHistory,
    processRawData,
    processRtkLibPosData,
    clearBuffer,
  }
}

// 示例使用
// const { parseNmea, currentData, latestPosition } = useNmea()
// const result = parseNmea('$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*47')
