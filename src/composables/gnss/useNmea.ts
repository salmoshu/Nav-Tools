import { ref, shallowRef, triggerRef, computed } from 'vue'
import { describeNmeaSignal, nmeaSatelliteNumber, SYS } from 'open-gnss-wasm/signals.js'
import type { SppSatellite } from 'open-gnss-wasm'
import { useGnssStore } from '@/stores/gnss'
import { NmeaStreamParser, validateNmeaChecksum } from '@/core/data/NmeaStreamParser'
import {
  SatelliteEpochAssembler,
} from '@/core/gnss/SatelliteEpochAssembler'
import { SatelliteEpochStore } from '@/core/gnss/SatelliteEpochStore'
import { NumericEpochStore } from '@/core/gnss/NumericEpochStore'
import { recordingClockDifference } from '@/core/gnss/EpochSelection'
import {
  SatelliteDetailEpochStore,
  type SatelliteDetailSample,
  type SatelliteSignalSample,
} from '@/core/gnss/SatelliteDetailEpochStore'
import type { SppObservations } from '@/core/gnss/RtcmSppSession'
import { SnrHistoryStore } from '@/core/gnss/SnrHistoryStore'
import { RtkSolutionParser, rtkSolutionUtcTimeMs, type RtkSolution } from '@/core/gnsslib/RtkSolution'
import { t } from '@/i18n'

// Keep object-heavy legacy histories bounded; reuse the same count as a roughly
// one-point-per-second map budget for a 12 h, 10 Hz file.
const MAX_NMEA_DATA = 12 * 3600
const HISTORY_TRIM_SIZE = 3600
const SATELLITE_TTL_MS = 3000
const satelliteSystems = ['OTHER', 'GPS', 'GLONASS', 'GALILEO', 'BEIDOU', 'QZSS', 'SBAS', 'NAVIC']
const TIMELINE_INCREMENTAL_POINT_LIMIT = 1024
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
const speedEpochHistory = shallowRef(new NumericEpochStore(['SPEED', 'QUALITY']))
const mapPositionEpochHistory = new NumericEpochStore(
  ['LONGITUDE', 'LATITUDE', 'QUALITY', 'UTC_TIME'],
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
const utcTime = [0, 0, 0, 0, 0, 0]
let firstLLh: [number | null, number | null, number | null] | null = null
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
let timelineProjectionActive = false
let timelineDeviationIndex = -1
let timelineMapIndex = -1

function trimHistory<T>(records: T[]): void {
  if (records.length > MAX_NMEA_DATA) {
    records.splice(0, Math.min(HISTORY_TRIM_SIZE, records.length - MAX_NMEA_DATA + HISTORY_TRIM_SIZE))
  }
}

function publishPendingData(): void {
  if (batchDepth > 0) return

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

function beginBulkImport(): void {
  batchDepth += 1
}

function endBulkImport(): void {
  if (batchDepth === 0) return
  batchDepth -= 1
  publishPendingData()
}

function llhToEnu(latitude: number, longitude: number, firstLatitude: number, firstLongitude: number) {
  const enuE = (longitude - firstLongitude) * 111320 * Math.cos(firstLatitude * Math.PI / 180);
  const enuN = (latitude - firstLatitude) * 110574;
  const roundedE = Math.round(enuE * 1000) / 1000;
  const roundedN = Math.round(enuN * 1000) / 1000;
  return [roundedE, roundedN]
}

function addNmeaData(data: NmeaData) {
  nmeaData.value.push(data)
  trimHistory(nmeaData.value)
  nmeaDataDirty = true
  if (data.enuE !== null && data.enuN !== null) {
    deviationPoints.value.push([
      Number(data.enuE),
      Number(data.enuN),
      Number(data.quality ?? 0),
    ])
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

  const point: [number, number, number] = [
    Number(longitude),
    Number(latitude),
    Number(quality),
  ]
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

function rebuildMapTrackFromPositionHistory(
  maxPoints = MAX_NMEA_DATA,
  endIndex = mapPositionEpochHistory.length - 1,
): void {
  const history = mapPositionEpochHistory
  const lastIndex = Math.min(history.length - 1, Math.max(-1, Math.floor(endIndex)))
  const sourceLength = lastIndex + 1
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
  timelineMapIndex = lastIndex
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
): void {
  if (!time || !isFinite(longitude) || !isFinite(latitude)) return
  mapPositionEpochHistory.append(
    time,
    {
      LONGITUDE: longitude,
      LATITUDE: latitude,
      QUALITY: quality,
      UTC_TIME: utcTimeMs,
    },
    { replaceLast: true },
  )
}

function rebuildDeviationFromPositionHistory(
  maxPoints = MAX_NMEA_DATA,
  endIndex = positionEpochHistory.value.length - 1,
): void {
  const history = positionEpochHistory.value
  const lastIndex = Math.min(history.length - 1, Math.max(-1, Math.floor(endIndex)))
  const sourceLength = lastIndex + 1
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

  deviationPoints.value = [...selectedIndices]
    .sort((left, right) => left - right)
    .map(
      (index): [number, number, number] => [
        history.getValue('E', index) ?? 0,
        history.getValue('N', index) ?? 0,
        history.getValue('QUALITY', index) ?? 0,
      ],
    )
  timelineDeviationIndex = lastIndex
  deviationPointsDirty = true
  publishPendingData()
}

function appendPositionEpoch(data: NmeaData): void {
  if (!pendingGgaEpochTime || data.enuE === null || data.enuN === null) return
  if (firstAltitude === null && data.altitude !== null) {
    firstAltitude = Number(data.altitude)
  }
  const up =
    data.altitude !== null && firstAltitude !== null
      ? Number(data.altitude) - firstAltitude
      : null
  positionEpochHistory.value.append(pendingGgaEpochTime, {
    E: Number(data.enuE),
    N: Number(data.enuN),
    U: up,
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
  speedEpochHistory.value.append(
    time,
    { SPEED: speedKmh, QUALITY: quality },
    { replaceLast },
  )
  speedEpochHistoryDirty = true
}

function finiteStatusValue(value: unknown): number | null {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function appendStatusEpoch(time: string, replaceLast = true): void {
  if (!time) return
  const status = useGnssStore().status
  const dateMatch = status.utcTime.match(/^(\d{4})\/(\d{2})\/(\d{2})/)
  const date = dateMatch
    ? Math.floor(
        Date.UTC(Number(dateMatch[1]), Number(dateMatch[2]) - 1, Number(dateMatch[3])) /
          86_400_000,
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

function appendTimelineDeviationThrough(targetIndex: number): void {
  const history = positionEpochHistory.value
  for (let index = timelineDeviationIndex + 1; index <= targetIndex; index += 1) {
    deviationPoints.value.push([
      history.getValue('E', index) ?? 0,
      history.getValue('N', index) ?? 0,
      history.getValue('QUALITY', index) ?? 0,
    ])
    trimHistory(deviationPoints.value)
  }
  timelineDeviationIndex = targetIndex
  deviationPointsDirty = true
}

function appendTimelineMapThrough(targetIndex: number): void {
  const history = mapPositionEpochHistory
  for (let index = timelineMapIndex + 1; index <= targetIndex; index += 1) {
    const longitude = history.getValue('LONGITUDE', index)
    const latitude = history.getValue('LATITUDE', index)
    if (
      longitude === null ||
      latitude === null ||
      (longitude === 0 && latitude === 0) ||
      Math.abs(longitude) > 180 ||
      Math.abs(latitude) > 90
    ) {
      continue
    }
    const previous = mapTrackPoints.value.at(-1)
    if (previous && previous[0] === longitude && previous[1] === latitude) continue
    mapTrackPoints.value.push([
      longitude,
      latitude,
      history.getValue('QUALITY', index) ?? 0,
    ])
    trimHistory(mapTrackPoints.value)
  }
  timelineMapIndex = targetIndex
  mapTrackPointsDirty = true
}

function relativeTimelineElapsed(history: { length: number; getTimestamp(index: number): number }, elapsed: number): number {
  return history.length
    ? elapsed - recordingClockDifference(history.getTimestamp(0), statusEpochHistory.value.getTimestamp(0))
    : elapsed
}

function syncTimelineProjection(elapsedMilliseconds: number): void {
  if (!timelineProjectionActive) return

  runInBatch(() => {
    const deviationTarget =
      positionEpochHistory.value.findNearestElapsedTime(relativeTimelineElapsed(positionEpochHistory.value, elapsedMilliseconds))
    if (
      deviationTarget < timelineDeviationIndex ||
      deviationTarget - timelineDeviationIndex > TIMELINE_INCREMENTAL_POINT_LIMIT
    ) {
      rebuildDeviationFromPositionHistory(MAX_NMEA_DATA, deviationTarget)
    } else if (deviationTarget > timelineDeviationIndex) {
      appendTimelineDeviationThrough(deviationTarget)
    }

    const mapTarget = mapPositionEpochHistory.findNearestElapsedTime(relativeTimelineElapsed(mapPositionEpochHistory, elapsedMilliseconds))
    if (
      mapTarget < timelineMapIndex ||
      mapTarget - timelineMapIndex > TIMELINE_INCREMENTAL_POINT_LIMIT
    ) {
      rebuildMapTrackFromPositionHistory(MAX_NMEA_DATA, mapTarget)
    } else if (mapTarget > timelineMapIndex) {
      appendTimelineMapThrough(mapTarget)
    }
  })
}

function prepareTimelineProjection(mode: 'loaded' | 'replay'): void {
  timelineProjectionActive = mode === 'replay'
  timelineDeviationIndex = positionEpochHistory.value.length - 1
  timelineMapIndex = mapPositionEpochHistory.length - 1

  if (!timelineProjectionActive) return

  runInBatch(() => {
    deviationPoints.value = []
    mapTrackPoints.value = []
    timelineDeviationIndex = -1
    timelineMapIndex = -1
    lastMapTrackEpochTime = ''
    lastMapTrackSource = null
    deviationPointsDirty = true
    mapTrackPointsDirty = true
  })
}

function applyTimelineEpoch(index: number): void {
  applyStatusEpoch(index)
  const statusHistory = statusEpochHistory.value
  if (index < 0 || index >= statusHistory.length) return
  const elapsedMilliseconds = statusHistory.getElapsedTime(index)
  syncTimelineProjection(elapsedMilliseconds)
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
  ggaData.value.push(data)
  trimHistory(ggaData.value)
  ggaDataDirty = true
  publishPendingData()
}

function timeArrToString(time: number[]): string {
  const pad2 = (value: number) => String(Math.trunc(value)).padStart(2, '0')
  const seconds = Number(time[5] ?? 0).toFixed(3).padStart(6, '0')
  return `20${pad2(time[0])}/${pad2(time[1])}/${pad2(time[2])} ${pad2(time[3])}:${pad2(time[4])}:${seconds}`
}

function addSatelliteSnrData(data: SatelliteDetailSample) {
  const key = `${data.constellation}-${data.prn}`
  const previous = pendingSatelliteDetails.get(key)
  let readings = previous?.signals
  if (data.signals) {
    const signals = new Map((readings ?? []).map((signal) => [signal.id, signal]))
    for (const signal of data.signals) signals.set(signal.id, signal)
    readings = [...signals.values()]
  }
  const previousAngles = data.positionKnown === false && previous && previous.positionKnown !== false
    ? { elevation: previous.elevation, azimuth: previous.azimuth, positionKnown: true }
    : {}
  const item = {
    ...data,
    ...previousAngles,
    ...(readings?.length ? { signals: readings, snr: Math.max(data.snr, ...readings.map(({ snr }) => snr)) } : {}),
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
      id: `rtcm:${code}`, code, band, label, frequencyHz, snr,
    }))
    const detail: SatelliteDetailSample = {
      constellation, prn: satelliteNumber, elevation, azimuth, positionKnown,
      timestamp, usedInFix: used, signals, snr: Math.max(0, ...signals.map(({ snr }) => snr)),
    }
    const key = `${constellation}-${satelliteNumber}`
    latestSatelliteData.set(key, detail)
    pendingSatelliteDetails.set(key, detail)
    if (used) latestUsedSatellites.add(key)
    details.push(detail)
  }
  satelliteEpochAssembler.clear()
  satelliteEpochAssembler.addGsv({ source: 'rtcm3', totalMessages: 1, messageNumber: 1, satellites: details })
  hasGsvData.value = true
  satelliteDataDirty = true
}

function commitSatelliteEpoch(rawGgaTime: string, observations?: readonly SppSatellite[]): void {
  if (observations) applySppObservations(observations)
  const sample = satelliteEpochAssembler.commit(rawGgaTime)
  satelliteEpochHistory.value.append(sample)
  if (sample.complete) useGnssStore().status.satsVisible = String(sample.total)
  if (pendingGsa && !observations) {
    latestUsedSatellites = new Set(pendingUsedSatellites)
    for (const prn of pendingUnscopedUsedPrns) {
      const matching = [...pendingSatelliteDetails].filter(([, sat]) => Number(sat.prn) === prn)
      if (matching.length === 1) latestUsedSatellites.add(matching[0][0])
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
  const details = pendingSatelliteDetails.size > 0
    ? [...pendingSatelliteDetails.values()]
    : pendingGsa ? [...latestSatelliteData.values()] : undefined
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
  rawSatellitesUsed: string | number,
  source: 'gga' | 'rtklib-pos',
  quality: number,
): void {
  if (!epochTime.trim()) return
  const hasValue = typeof rawSatellitesUsed === 'number' || rawSatellitesUsed.trim().length > 0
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
  GSA = 'GSA',
  RMC = 'RMC',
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
  latitude: number
  nsIndicator: string
  longitude: number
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

// GSA语句结构
interface GsaData {
  mode: string
  fixType: string
  selectedSatellites: string[]
  pdop: string
  hdop: string
  vdop: string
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
const currentData = ref<NmeaData>({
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
  raw: ''
})

const currentGgaData = ref<GgaData>({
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
  dgpsStation: ''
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

const enableWindow = ref(false);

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

export function numberToQuality (num: number) {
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
    default:
      return t('data.qualityUnknown')
  }
}

function rmcModeToQuality(status: RmcData['status'], mode: string): number {
  if (status !== 'A' || mode === 'N') return 0
  switch (mode) {
    case 'R':
      return 4
    case 'F':
      return 5
    case 'D':
      return 2
    default:
      return 1
  }
}

/** Convert RTKLIB solution Q values to the GNSS panel's NMEA-style quality scale. */
function rtkSolutionQualityToGnssQuality(quality: number): number {
  switch (quality) {
    case 1: return 4 // SOLQ_FIX
    case 2: return 5 // SOLQ_FLOAT
    case 3: return 2 // SOLQ_FIX_WL / SBAS in older RTKLIB variants
    case 4: return 2 // SOLQ_DGPS
    case 5: return 1 // SOLQ_SINGLE
    case 6: return 6 // SOLQ_PPP
    case 7: return 1 // SOLQ_DR
    default: return 0
  }
}

const streamParser = new NmeaStreamParser()
const rtkSolutionParser = new RtkSolutionParser()
let rtkSolutionBuffer = ''

export function useNmea() {
  // 计算属性：信号质量
  const signalQuality = computed(() => {
    if (!currentData.value.satellites || !currentData.value.hdop) return t('data.signalNone')
    if (currentData.value.satellites >= 8 && currentData.value.hdop <= 2) return t('data.signalExcellent')
    if (currentData.value.satellites >= 4 && currentData.value.hdop <= 5) return t('data.signalGood')
    return t('data.signalFair')
  })

  // 计算属性：定位状态
  const fixStatus = computed(() => {
    return currentData.value.status === 'A' ? t('data.fixPositioned') : t('data.fixNotPositioned')
  })


  // 解析GGA语句
  function parseGga(sentence: string, observations?: readonly SppSatellite[]): Partial<NmeaData> {
    const gnssStore = useGnssStore()

    const parts = sentence.split(',')
    if (parts.length < 15) return {}

    let time = ''
    const timeParts = parts[1]
    const hasMatchingSpeed =
      latestSpeedEpochTime === timeParts && latestSpeedKmh !== null
    pendingGgaEpochTime = timeParts
    latestSpeedEpochTime = timeParts
    utcTime[3] = parseInt(timeParts.substring(0, 2))
    utcTime[4] = parseInt(timeParts.substring(2, 4))
    utcTime[5] = parseFloat(timeParts.substring(4))
    if (utcTime[0] !== 0) {
      time = timeArrToString(utcTime)
    }

    const latDeg = Math.floor(parseFloat(parts[2]) / 100)
    const latMin = parseFloat(parts[2]) - latDeg * 100
    const latRes = latDeg + latMin / 60

    const lonDeg = Math.floor(parseFloat(parts[4]) / 100)
    const lonMin = parseFloat(parts[4]) - lonDeg * 100
    const lonRes = lonDeg + lonMin / 60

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
      dgpsStation: parts[14].split('*')[0]
    }

    // GSV blocks in the supported receiver stream precede their matching GGA.
    // Commit here so every GGA epoch gets one speed-independent satellite snapshot.
    commitSatelliteEpoch(timeParts, observations)
    commitSatelliteCountEpoch(timeParts, data.satellites, 'gga', parseInt(data.quality) || 0)
    addGgaData(data)

    gnssStore.status.utcTime = data.time
    const ggaQuality = parseInt(data.quality) || 0
    gnssStore.status.fixMode = numberToQuality(ggaQuality)
    gnssStore.status.quality = ggaQuality
    // Keep the current fix and replay snapshots at the track's full precision.
    // Coordinate formatting belongs to the status view, not the stored position.
    gnssStore.status.longitude = lonRes
    gnssStore.status.latitude = latRes
    gnssStore.status.altitude = parseFloat(data.altitude)
    gnssStore.status.altitudeMsl = parseFloat((parseFloat(data.altitude) + parseFloat(data.geoidHeight)).toFixed(2))
    gnssStore.status.HDOP = data.hdop
    gnssStore.status.satsUsed = data.satellites
    appendMapPositionEpoch(timeParts, lonRes, latRes, ggaQuality)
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
      altitude: parseFloat(data.altitude) || null,
      satellites: parseInt(data.satellites) || null,
      hdop: parseFloat(data.hdop) || null,
      status: data.quality === '0' ? 'V' : 'A',
      quality: parseInt(data.quality),
      raw: sentence
    }
  }

  // 解析GSV语句
  function appendRtkSolution(solution: RtkSolution): void {
    const gnssStore = useGnssStore()
    const quality = rtkSolutionQualityToGnssQuality(solution.quality)
    commitSatelliteCountEpoch(solution.time, solution.satellites, 'rtklib-pos', quality)
    if (!Number.isFinite(solution.latitude) || !Number.isFinite(solution.longitude) ||
        !Number.isFinite(solution.height) || Math.abs(solution.latitude) > 90 ||
        Math.abs(solution.longitude) > 180) return

    if (firstLLh === null) firstLLh = [solution.latitude, solution.longitude, solution.height]
    const enuEN = llhToEnu(solution.latitude, solution.longitude, firstLLh[0] as number, firstLLh[1] as number)
    pendingGgaEpochTime = solution.time
    const data: NmeaData = {
      time: solution.time,
      firstLatitude: firstLLh[0],
      firstLongitude: firstLLh[1],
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
    appendPositionEpoch(data)
    addNmeaData(data)

    gnssStore.status.utcTime = solution.time
    gnssStore.status.fixMode = numberToQuality(quality)
    gnssStore.status.quality = quality
    gnssStore.status.longitude = solution.longitude
    gnssStore.status.latitude = solution.latitude
    gnssStore.status.altitude = solution.height
    gnssStore.status.altitudeMsl = solution.height
    gnssStore.status.satsUsed = String(solution.satellites)
    appendMapPositionEpoch(
      solution.time,
      solution.longitude,
      solution.latitude,
      quality,
      solution.timeSystem ? rtkSolutionUtcTimeMs(solution) : null,
    )
    appendStatusEpoch(solution.time)
  }

  function parseGsv(sentence: string): Partial<NmeaData> {
    hasGsvData.value = true
    const gnssStore = useGnssStore()
    const parts = sentence.split('*', 1)[0].split(',')
    if (parts.length < 8) return {}

    const [, totalMessages, messageNumber, satellitesInView] = parts
    const talker = sentence.substring(1, 3)
    const signal = (parts.length - 4) % 4 === 1 ? parts[parts.length - 1].trim().toUpperCase() : ''
    const satellites: SatelliteDetailSample[] = []
    const timestamp = new Date().toISOString()
    for (let i = 4; i + 3 < parts.length; i += 4) {
      const identity = nmeaSatelliteIdentity(talker, Number(parts[i]))
      if (!identity) continue
      const value = Number(parts[i + 3])
      const snr = Number.isFinite(value) ? Math.max(0, value) : 0
      let reading: SatelliteSignalSample | undefined
      if (/^[1-9A-F]$/.test(signal)) {
        const description = describeNmeaSignal(satelliteSystems.indexOf(identity.constellation), signal)
        reading = {
          id: `nmea:${signal}`,
          label: description?.label ?? `Signal ${signal}`,
          band: description?.band,
          snr,
        }
      }
      const satellite: SatelliteDetailSample = {
        ...identity,
        elevation: Number(parts[i + 1]) || 0,
        azimuth: Number(parts[i + 2]) || 0,
        snr,
        ...(reading ? { signals: [reading] } : {}),
        timestamp,
        ...(parts[i + 1] === '' || parts[i + 2] === '' ? { positionKnown: false } : {}),
      }
      satellites.push(satellite)
      addSatelliteSnrData(satellite)
    }

    satelliteEpochAssembler.addGsv({
      source: `${talker}:${signal}`,
      totalMessages: Number(totalMessages),
      messageNumber: Number(messageNumber),
      satellites,
    })

    gnssStore.status.satsVisible = satellitesInView

    return {
      satellites: Number(satellitesInView) || null,
      raw: sentence
    }
  }

  // 解析RMC语句
  function parseRmc(sentence: string): Partial<NmeaData> {
    const gnssStore = useGnssStore()
    const parts = sentence.split(',')
    if (parts.length < 12) return {}
    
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
      mode: parts[12]?.split('*')[0] || ''
    }
    
    // 计算速度（节转km/h）
    const speedKnots = parseFloat(data.speed) || 0
    const speedKmh = speedKnots * 1.852
    gnssStore.status.velocity = speedKmh.toFixed(2)
    const timeParts = data.time // Hhmmss.ss
    const dateParts = data.date // ddmmyy
    utcTime[0] = parseInt(dateParts.substring(4, 6))
    utcTime[1] = parseInt(dateParts.substring(2, 4))
    utcTime[2] = parseInt(dateParts.substring(0, 2))
    utcTime[3] = parseInt(timeParts.substring(0, 2))
    utcTime[4] = parseInt(timeParts.substring(2, 4))
    utcTime[5] = parseFloat(timeParts.substring(4))
    gnssStore.status.utcTime = timeArrToString(utcTime)

    const latDeg = Math.floor(parseFloat(parts[3]) / 100)
    const latMin = parseFloat(parts[3]) - latDeg * 100
    const latRes = latDeg + latMin / 60

    const lonDeg = Math.floor(parseFloat(parts[5]) / 100)
    const lonMin = parseFloat(parts[5]) - lonDeg * 100
    const lonRes = lonDeg + lonMin / 60

    // 用 RMC 定位补充轨迹：RMC 是标准位置语句，许多 NMEA 流（如 RMC-only
    // 或 GGA 未定位）不含可用 GGA 定位，若仅依赖 GGA 则轨迹图会空白。
    // RMC 携带有效定位（status=A）时同样写入轨迹，保证导入数据可见。
    const rmcLon = lonRes
    const rmcLat = latRes
    const rmcPosValid =
      data.status === 'A' &&
      Number.isFinite(rmcLon) &&
      Number.isFinite(rmcLat) &&
      !(rmcLon === 0 && rmcLat === 0) &&
      Math.abs(rmcLat) <= 90 &&
      Math.abs(rmcLon) <= 180
    const rmcQuality = rmcModeToQuality(data.status, data.mode)
    const hasMatchingGga =
      lastMapTrackEpochTime === data.time && lastMapTrackSource === 'GGA'
    if (rmcPosValid) {
      const accepted = upsertMapTrackPoint(rmcLon, rmcLat, rmcQuality, data.time, 'RMC')
      if (accepted) {
        gnssStore.status.longitude = rmcLon
        gnssStore.status.latitude = rmcLat
        gnssStore.status.quality = rmcQuality
        gnssStore.status.fixMode = numberToQuality(rmcQuality)
        appendMapPositionEpoch(data.time, rmcLon, rmcLat, rmcQuality)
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
      time: timeArrToString(utcTime),
      date: data.date,
      latitude: latRes,
      longitude: lonRes,
      speed: speedKmh,
      course: parseFloat(data.course) || null,
      status: data.status as 'A' | 'V' | null,
      raw: sentence
    }
  }

  // 解析VTG语句
  function parseVtg(sentence: string): Partial<NmeaData> {
    const gnssStore = useGnssStore()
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
      mode: parts[9]?.split('*')[0] || ''
    }
    
    const speedKmh = parseFloat(data.speedKmh) || 0
    gnssStore.status.velocity = speedKmh.toFixed(2)
    appendSpeedEpoch(latestSpeedEpochTime, speedKmh, latestSpeedQuality, true)
    appendStatusEpoch(latestSpeedEpochTime)
    
    return {
      speed: speedKmh,
      course: parseFloat(data.courseTrue) || null,
      raw: sentence
    }
  }

  function parseGsa(sentence: string): Partial<NmeaData> {
    const gnssStore = useGnssStore()
    const parts = sentence.split('*', 1)[0].split(',')
    if (parts.length < 18) return {}
    const data: GsaData = {
      mode: parts[1],
      fixType: parts[2],
      selectedSatellites: parts.slice(3, 15).filter(Boolean),
      pdop: parts[15],
      hdop: parts[16],
      vdop: parts[17],
    }
    pendingGsa = true
    const talker = sentence.substring(1, 3)
    const systemTalkers: Record<string, string> = { 1: 'GP', 2: 'GL', 3: 'GA', 4: 'GB', 5: 'GQ', 6: 'GI' }
    const systemTalker = talker === 'GN' ? systemTalkers[parts[18]] ?? talker : talker
    if (Number(data.fixType) >= 2) {
      for (const id of data.selectedSatellites) {
        const identity = nmeaSatelliteIdentity(systemTalker, Number(id))
        if (!identity) continue
        if (identity.constellation === 'UNKNOWN') pendingUnscopedUsedPrns.add(identity.prn)
        else pendingUsedSatellites.add(`${identity.constellation}-${identity.prn}`)
      }
    }
    gnssStore.status.PDOP = data.pdop
    gnssStore.status.HDOP = data.hdop
    return {
      mode: data.mode,
      selectedSatellites: data.selectedSatellites,
      pdop: parseFloat(data.pdop),
      hdop: parseFloat(data.hdop),
      vdop: parseFloat(data.vdop),
      raw: sentence
    }
  }

  // 解析GST语句（定位误差统计）
  function parseGst(sentence: string): Partial<NmeaData> {
    const gnssStore = useGnssStore()
    const parts = sentence.split(',')
    if (parts.length < 9) return {}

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
      console.warn('Invalid checksum:', sentence)
      // return { ...currentData.value, raw: sentence }
      return NmeaType.UNKNOWN
    }

    let parsedData: Partial<NmeaData> = {}

    if (sentence.includes('GGA')) {
      parsedData = parseGga(sentence, observations)
      const newData = {
        ...currentData.value,
        ...parsedData,
      }

      // ENU 原点必须取首个带有效坐标的历元。设备未定位阶段会输出空 GGA
      // （字段全为逗号，如 "$GNGGA,,,,,,,,,,,,,,*48"），若让空句占用原点，
      // firstLLh 被钉成 null 后再也不会重新初始化，下面的空值检查会把
      // 之后的所有有效历元整批丢弃——偏差图/地图轨迹全空
      // （rs-2.txt 样本实测复现：开头 8 条空句 + 678 条有效历元全军覆没）
      if (newData.latitude === null || newData.longitude === null ||
          !Number.isFinite(newData.latitude) || !Number.isFinite(newData.longitude)) {
        return NmeaType.UNKNOWN;
      }

      if (firstLLh === null) {
        firstLLh = [newData.latitude, newData.longitude, newData.altitude];
      }

      newData.firstLatitude = firstLLh[0];
      newData.firstLongitude = firstLLh[1];

      if (newData.firstLatitude === null || newData.firstLongitude === null) {
        return NmeaType.UNKNOWN;
      }

      let enuEN = llhToEnu(newData.latitude, newData.longitude, newData.firstLatitude, newData.firstLongitude);
      newData.enuE = enuEN[0];
      newData.enuN = enuEN[1];

      currentData.value = newData;

      appendPositionEpoch(newData)
      addNmeaData(newData);

      return NmeaType.GGA
    } else if (sentence.includes('RMC')) {
      parsedData = parseRmc(sentence)
      currentData.value = {
        ...currentData.value,
        ...parsedData,
      }
      return NmeaType.RMC
    } else if (sentence.includes('VTG')) {
      parsedData = parseVtg(sentence)
      currentData.value = {
        ...currentData.value,
        ...parsedData,
      }
      return NmeaType.VTG
    } else if (sentence.includes('GSV')) {
      parsedData = parseGsv(sentence)
      return NmeaType.GSV
    } else if (sentence.includes('GSA')) {
      parsedData = parseGsa(sentence)
      return NmeaType.GSA
    } else if (sentence.includes('GST')) {
      parsedData = parseGst(sentence)
      return NmeaType.GST
    } else {
      return NmeaType.UNKNOWN
    }
  }

  function parseNmea(sentence: string): NmeaType {
    return runInBatch(() => parseNmeaInternal(sentence))
  }

  // 批量解析函数
  function parseNmeaBatch(sentences: string[]): NmeaData[] {
    // return sentences.map(sentence => parseNmea(sentence.trim()))
    console.warn('parseNmeaBatch not supported')
    return new Array<NmeaData>()
  }

  // 获取统计数据
  function getStatistics() {
    const validPositions = nmeaData.value.filter(d => 
      d.latitude !== null && d.longitude !== null
    )
    
    return {
      totalRecords: nmeaData.value.length,
      validPositions: validPositions.length,
      avgSatellites: validPositions.reduce((sum, d) => sum + (d.satellites || 0), 0) / validPositions.length || 0,
      avgHdop: validPositions.reduce((sum, d) => sum + (d.hdop || 0), 0) / validPositions.length || 0,
    }
  }

  // 清除数据
  function clearData() {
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
    firstLLh = null
    firstAltitude = null
    pendingGgaEpochTime = ''
    latestSpeedEpochTime = ''
    latestSpeedKmh = null
    latestSpeedQuality = 0
    lastMapTrackEpochTime = ''
    lastMapTrackSource = null
    timelineProjectionActive = false
    timelineDeviationIndex = -1
    timelineMapIndex = -1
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
    utcTime.fill(0)
    streamParser.clear()
    rtkSolutionParser.reset()
    rtkSolutionBuffer = ''
    nmeaData.value = []
    ggaData.value = []
    deviationPoints.value = []
    mapTrackPoints.value = []
    satelliteSnrData.value = []  // 确保清除卫星数据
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
      raw: ''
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
      dgpsStation: ''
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
      for (const sentence of streamParser.push(rawData)) {
        const line = sentence.trim()
        const satellites = observations?.[index]
        const type = line.slice(3, 6)
        // The complete SPP epoch supplies these same observations at full precision.
        if (satellites && type === 'GSV') continue
        parseNmeaInternal(line, type === 'GGA' ? observations?.[index++] : undefined)
      }
    })
  }

  function processRtkLibPosData(rawData: string): void {
    if (!rawData) return
    rtkSolutionBuffer += rawData
    const lines = rtkSolutionBuffer.split(/\r?\n/)
    rtkSolutionBuffer = lines.pop() ?? ''
    runInBatch(() => {
      for (const line of lines) {
        const solution = rtkSolutionParser.addLine(line)
        if (solution) appendRtkSolution(solution)
      }
    })
  }

  // 添加清除缓冲区的函数
  function clearBuffer(resetParser = true): void {
    streamParser.clear()
    if (resetParser) rtkSolutionParser.reset()
    rtkSolutionBuffer = ''
  }
  
  // 根据Talker ID判断星座类型
  function nmeaSatelliteIdentity(talker: string, rawPrn: number) {
    if (!Number.isInteger(rawPrn) || rawPrn < 1) return undefined
    if (['GQ', 'GP', 'GN'].includes(talker) && rawPrn >= 193 && rawPrn <= 202)
      return { constellation: 'QZSS', prn: rawPrn - 192 }
    if (talker === 'GP' && rawPrn >= 33 && rawPrn <= 64)
      return { constellation: 'SBAS', prn: rawPrn }
    if (talker === 'GN' && rawPrn >= 65 && rawPrn <= 96)
      return { constellation: 'GLONASS', prn: rawPrn - 64 }
    const constellation = getConstellationFromTalkerId(talker)
    const prn = constellation === 'GLONASS' && rawPrn > 64 ? rawPrn - 64 : rawPrn
    if (constellation === 'QZSS' && prn > 10) return undefined
    return { constellation, prn }
  }

  function getConstellationFromTalkerId(talkerId: string): string {
    switch (talkerId) {
      case 'GP':
        return 'GPS'
      case 'GL':
        return 'GLONASS'
      case 'GA':
        return 'GALILEO'
      case 'GB':
      case 'BD':
        return 'BEIDOU'
      case 'GQ':
        return 'QZSS'
      case 'GI':
        return 'NAVIC'
      case 'GS':
        return 'SBAS'
      default:
        return 'UNKNOWN'
    }
  }
  
    return {
      nmeaData,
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
      prepareTimelineProjection,
      clearSatelliteEpochHistory,
      clearSatelliteCountHistory,
      processRawData,
      processRtkLibPosData,
      clearBuffer
    }
  }

// 示例使用
// const { parseNmea, currentData, latestPosition } = useNmea()
// const result = parseNmea('$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*47')
