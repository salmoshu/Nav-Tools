import { computed, ref, shallowRef, triggerRef } from 'vue'
import { NumericEpochStore } from '@/core/gnss/NumericEpochStore'
import { parseNmeaHeading, type NmeaTrueHeading } from '@/core/data/NmeaHeading'
import { validateNmeaChecksum } from '@/core/data/NmeaStreamParser'
import { ecefToLlh, type RtkSolution, type RtkSolutionReference } from '@/core/gnsslib/RtkSolution'
import type { MovingBaseEpoch, Vector3 } from '@/core/gnsslib/MovingBase'
import type { FileTimeline } from '../useFileTimeline'

export type AntennaRole = 'rover' | 'base'
export const NMEA_HEADING_TIMEOUT_MS = 2000
export type OrientationField =
  | 'BASE_E'
  | 'BASE_N'
  | 'BASE_U'
  | 'HEADING'
  | 'PITCH'
  | 'HEADING_STD'
  | 'PITCH_STD'
  | 'LENGTH'
  | 'ERROR_MM'
  | 'RESIDUAL_MM'
  | 'OFFSET_MS'
  | 'BASELINE_E'
  | 'BASELINE_N'
  | 'BASELINE_U'
  | 'RATIO'

const common = ['HEADING', 'QUALITY', 'RTK_QUALITY', 'SATELLITES']
const mbFields = [
  ...common,
  'PITCH',
  'HEADING_STD',
  'PITCH_STD',
  'LENGTH',
  'ERROR_MM',
  'RESIDUAL_MM',
  'OFFSET_MS',
  'RATIO',
  'BASELINE_E',
  'BASELINE_N',
  'BASELINE_U',
  'RX',
  'RY',
  'RZ',
  'BX',
  'BY',
  'BZ',
  'DX',
  'DY',
  'DZ',
  'BASE_E',
  'BASE_N',
  'BASE_U',
  'ROVER_E',
  'ROVER_N',
  'ROVER_LAT',
  'ROVER_LON',
  'BASE_LAT',
  'BASE_LON',
  'RAW_H',
  'RAW_P',
  'SOLVED',
  'FIXED',
  'HOLD',
  'WEEK',
  'TOW',
  'SDE',
  'SDN',
  'SDU',
  'SDEN',
  'SDNU',
  'SDUE',
]
const nmeaFields = [...common, 'LAT', 'LON', 'ALT']
const scaled = (x: number | null, scale: number) => (x === null ? null : x * scale)

/** Both trajectories must share a fixed origin. The baseline ENU in a file moves with Base. */
function localFrame(origin: Vector3, llh: RtkSolutionReference) {
  const lat = (llh.latitude * Math.PI) / 180,
    lon = (llh.longitude * Math.PI) / 180
  const sl = Math.sin(lon),
    cl = Math.cos(lon),
    sp = Math.sin(lat),
    cp = Math.cos(lat)
  return (point: Vector3): Vector3 => {
    const x = point[0] - origin[0],
      y = point[1] - origin[1],
      z = point[2] - origin[2]
    return [
      -sl * x + cl * y,
      -sp * cl * x - sp * sl * y + cp * z,
      cp * cl * x + cp * sl * y + sp * z,
    ]
  }
}

export function readMovingBase(store: NumericEpochStore, index: number): MovingBaseEpoch {
  const value = (key: string) => store.getValue(key, index)
  function triple(a: string, b: string, c: string): Vector3 | null {
    const x = value(a),
      y = value(b),
      z = value(c)
    return x === null || y === null || z === null ? null : [x, y, z]
  }
  const quality = value('RTK_QUALITY')
  const heading = value('HEADING')
  return {
    week: value('WEEK')!,
    tow: value('TOW')!,
    legacy: quality === null,
    quality,
    solved: !!value('SOLVED'),
    fixed: !!value('FIXED'),
    hold: !!value('HOLD'),
    rover: triple('RX', 'RY', 'RZ'),
    base: triple('BX', 'BY', 'BZ'),
    delta: triple('DX', 'DY', 'DZ'),
    enu: triple('BASELINE_E', 'BASELINE_N', 'BASELINE_U'),
    length: value('LENGTH'),
    lengthError: scaled(value('ERROR_MM'), 0.001),
    residual: scaled(value('RESIDUAL_MM'), 0.001),
    timeDifference: scaled(value('OFFSET_MS'), 0.001),
    rawHeading: value('RAW_H'),
    rawPitch: value('RAW_P'),
    heading: heading === null ? null : value('RAW_H'),
    pitch: value('PITCH'),
    headingStd: value('HEADING_STD'),
    pitchStd: value('PITCH_STD'),
    satellites: value('SATELLITES'),
    ratio: value('RATIO'),
    uncertainty: ['SDE', 'SDN', 'SDU', 'SDEN', 'SDNU', 'SDUE'].map(value),
  }
}

export interface OrientationReading {
  index: number
  time: string
  heading: number | null
  pitch: number | null
  quality: number | null
  satellites: number | null
  mb: MovingBaseEpoch | null
  rover: RtkSolutionReference | null
  base: RtkSolutionReference | null
}

export interface HeadingFix {
  time: string
  latitude: number | null
  longitude: number | null
  altitude: number | null
  quality: number
  satellites: number | null
}

/** Each receiver/solver session owns its own columnar store. No per-epoch Vue proxies. */
export function createGnssAttitude(
  nmeaHistory?: () => {
    counts: NumericEpochStore
    positions: NumericEpochStore
    heightField: 'ALTITUDE_MSL' | 'HEIGHT'
  },
) {
  const source = ref<'mb' | 'nmea' | null>(null)
  const history = shallowRef(new NumericEpochStore(mbFields, { valuePrecision: 'float64' }))
  const revision = ref(0)
  const validCount = ref(0)
  let valid = 0,
    dirty = false
  let frame: ReturnType<typeof localFrame> | undefined
  // A heading sentence can follow its GGA in a later serial read / IPC event.
  // RMC only delimits epochs. Its course over ground is never a heading.
  let epoch:
    { clock: number; fix?: HeadingFix; reading?: NmeaTrueHeading; started: number } | undefined
  let live = false
  let expiry: ReturnType<typeof setTimeout> | undefined
  const stale = ref(false)

  function setLive(active: boolean) {
    live = active
    epoch = undefined
    stale.value = active
    clearTimeout(expiry)
  }

  function clear() {
    setLive(false)
    source.value = null
    history.value.clear()
    valid = 0
    dirty = true
    frame = undefined
    publish()
  }

  function publish() {
    if (!dirty) return
    dirty = false
    validCount.value = valid
    revision.value++
    triggerRef(history)
  }

  // With HDT only, the first valid heading might arrive minutes after the first GGA.
  // Backfill these empty readings once, without allocating a second store on ordinary NMEA streams.
  function includePreviousFixes(store: NumericEpochStore) {
    if (!nmeaHistory) return
    const { counts, positions, heightField } = nmeaHistory()
    let p = 0
    for (let i = 0; i < counts.length - 1; i++) {
      const time = counts.getTimestamp(i)
      while (p < positions.length && positions.getTimestamp(p) < time) p++
      const quality = counts.getValue('QUALITY', i)
      const match = quality && p < positions.length && positions.getTimestamp(p) === time
      store.appendAt(counts, i, {
        QUALITY: quality,
        SATELLITES: counts.getValue('SATS_USED', i),
        LAT: match ? positions.getValue('LATITUDE', p) : null,
        LON: match ? positions.getValue('LONGITUDE', p) : null,
        ALT: match ? positions.getValue(heightField, p) : null,
      })
    }
  }

  function append(
    type: 'mb' | 'nmea',
    time: string,
    fields: Record<string, number | null | undefined>,
  ) {
    if (source.value !== type) {
      history.value = new NumericEpochStore(type === 'mb' ? mbFields : nmeaFields, {
        valuePrecision: 'float64',
      })
      if (type === 'nmea' && !source.value) includePreviousFixes(history.value)
      valid = 0
      source.value = type
    }
    const store = history.value
    const n = store.length
    const wasValid = n > 0 && store.getValue('HEADING', n - 1) !== null
    const index = store.append(time, fields, { replaceLast: true })
    if (index < n && wasValid) valid--
    const heading = fields.HEADING
    if (heading != null) {
      valid++
      const prev = index > 0 && !store.isGap(index) ? store.getValue('HEADING', index - 1) : null
      if (prev !== null && Math.abs(heading - prev) > 180) {
        fields.HEADING = heading + Math.round((prev - heading) / 360) * 360
        store.append(time, fields, { replaceLast: true })
      }
    }
    dirty = true
  }

  function appendGap(time: string, m: MovingBaseEpoch) {
    append('mb', time, {
      WEEK: m.week,
      TOW: m.tow,
      SOLVED: +m.solved,
      FIXED: +m.fixed,
      HOLD: +m.hold,
      QUALITY: 0,
      RTK_QUALITY: m.quality,
      SATELLITES: m.satellites,
    })
  }

  function appendSolution(solution: RtkSolution, quality: number) {
    const m = solution.movingBase
    if (!m?.rover) return
    frame ??= localFrame(m.rover, solution)
    const position = frame(m.rover)
    const base = m.base && frame(m.base)
    const llh = m.base && ecefToLlh(...m.base)
    const [sde, sdn, sdu, sden, sdnu, sdue] = m.uncertainty
    append('mb', solution.time, {
      WEEK: m.week,
      TOW: m.tow,
      SOLVED: +m.solved,
      FIXED: +m.fixed,
      HOLD: +m.hold,
      QUALITY: quality,
      RTK_QUALITY: m.quality,
      SATELLITES: m.satellites,
      RATIO: m.ratio,
      HEADING: m.heading,
      PITCH: m.pitch,
      RAW_H: m.rawHeading,
      RAW_P: m.rawPitch,
      HEADING_STD: m.headingStd,
      PITCH_STD: m.pitchStd,
      LENGTH: m.length,
      ERROR_MM: scaled(m.lengthError, 1000),
      RESIDUAL_MM: scaled(m.residual, 1000),
      OFFSET_MS: scaled(m.timeDifference, 1000),
      RX: m.rover[0],
      RY: m.rover[1],
      RZ: m.rover[2],
      BX: m.base?.[0],
      BY: m.base?.[1],
      BZ: m.base?.[2],
      DX: m.delta?.[0],
      DY: m.delta?.[1],
      DZ: m.delta?.[2],
      BASELINE_E: m.enu?.[0],
      BASELINE_N: m.enu?.[1],
      BASELINE_U: m.enu?.[2],
      BASE_E: base?.[0],
      BASE_N: base?.[1],
      BASE_U: base?.[2],
      BASE_LAT: llh?.latitude,
      BASE_LON: llh?.longitude,
      ROVER_E: position[0],
      ROVER_N: position[1],
      ROVER_LAT: solution.latitude,
      ROVER_LON: solution.longitude,
      SDE: sde,
      SDN: sdn,
      SDU: sdu,
      SDEN: sden,
      SDNU: sdnu,
      SDUE: sdue,
    })
    return position
  }

  function appendHeading(fix: HeadingFix, heading: number | null) {
    append('nmea', fix.time, {
      HEADING: heading,
      QUALITY: fix.quality,
      SATELLITES: fix.satellites,
      LAT: fix.latitude,
      LON: fix.longitude,
      ALT: fix.altitude,
    })
    if (!live) return
    clearTimeout(expiry)
    stale.value = false
    if (heading !== null)
      expiry = setTimeout(() => {
        stale.value = true
      }, NMEA_HEADING_TIMEOUT_MS)
  }

  function observeNmea(line: string, fix?: HeadingFix) {
    const type = line.slice(3, 6)
    if (type === 'RMC' || type === 'GGA') {
      if (!validateNmeaChecksum(line)) return
      const raw = line.split(',', 2)[1]
      if (!/^(?:[01]\d|2[0-3])[0-5]\d[0-5]\d(?:\.\d+)?$/.test(raw)) {
        epoch = undefined
        stale.value = live
        return
      }
      const clock = Number(raw)
      if (epoch?.clock !== clock) {
        epoch = { clock, started: live ? Date.now() : 0 }
        stale.value = live
      }
      if (type !== 'GGA') return
      if (!fix) {
        epoch = undefined
        stale.value = live
        return
      }
      epoch.fix = fix
      if (epoch.reading || source.value === 'nmea')
        appendHeading(fix, epoch.reading?.degrees ?? null)
      return
    }
    if (!epoch || (type !== 'HDT' && type !== 'THS')) return
    if (live && Date.now() - epoch.started >= NMEA_HEADING_TIMEOUT_MS) return
    const reading = parseNmeaHeading(line)
    if (!reading || (epoch.reading?.type === 'THS' && reading.type === 'HDT')) return
    epoch.reading = reading
    if (epoch.fix) appendHeading(epoch.fix, reading.degrees)
  }

  function current(timeline: FileTimeline) {
    return computed<OrientationReading | null>(() => {
      const store = history.value
      if (!store.length || timeline.indexing.value) return null
      const elapsed = timeline.active.value ? timeline.elapsedFor(store) : store.duration
      const index = timeline.active.value ? store.findNearestElapsedTime(elapsed) : store.length - 1
      // A missing epoch has no heading. Do not clamp to the closest valid sample.
      if (index < 0 || Math.abs(store.getElapsedTime(index) - elapsed) > 0.5) return null
      const value = (key: string) => store.getValue(key, index)
      const mb = source.value === 'mb' ? readMovingBase(store, index) : null
      const base = mb?.base,
        rover = mb?.rover
      const lat = mb ? null : value('LAT'),
        lon = mb ? null : value('LON'),
        alt = mb ? null : value('ALT')
      const h =
        !timeline.active.value && source.value === 'nmea' && stale.value ? null : value('HEADING')
      return {
        index,
        time: store.formatTime(index),
        mb,
        quality: value('RTK_QUALITY'),
        satellites: value('SATELLITES'),
        heading: h === null ? null : ((h % 360) + 360) % 360,
        pitch: mb?.pitch ?? null,
        rover: rover
          ? ecefToLlh(...rover)
          : lat !== null && lon !== null
            ? { latitude: lat, longitude: lon, height: alt ?? NaN }
            : null,
        base: base ? ecefToLlh(...base) : null,
      }
    })
  }
  return {
    history,
    source,
    validCount,
    revision,
    appendSolution,
    appendGap,
    observeNmea,
    setLive,
    publish,
    clear,
    current,
  }
}
export type GnssAttitude = ReturnType<typeof createGnssAttitude>
