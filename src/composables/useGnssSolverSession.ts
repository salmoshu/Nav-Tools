import { TextLines } from '@/core/data/TextLines'
import { computed, reactive, ref, shallowRef, triggerRef, type InjectionKey, type Ref } from 'vue'
import { createLocalFrame } from '@/core/gnss/LocalFrame'
import { rtkQualityToGnssQuality } from '@/core/gnss/NmeaFix'
import { NumericEpochStore } from '@/core/gnss/NumericEpochStore'
import { SatelliteEpochStore } from '@/core/gnss/SatelliteEpochStore'
import { SnrHistoryStore } from '@/core/gnss/SnrHistoryStore'
import type { SatelliteDetailSample } from '@/core/gnss/SatelliteDetailEpochStore'
import {
  RtkSolutionParser,
  NmeaRtkSolutionParser,
  rtkSolutionUtcTimeMs,
  type RtkSolution,
  type RtkSolutionParserOptions,
} from '@/core/gnsslib/RtkSolution'
import { NmeaStreamParser } from '@/core/data/NmeaStreamParser'
import { createFileTimeline } from './useFileTimeline'
import { useConsole, type ConsoleState } from './flow/useConsole'
import type { GnssDisplayContext } from './gnss/GnssDisplayContext'
import { createGnssAttitude, readMovingBase } from './gnss/useGnssAttitude'
import { registerStatusSource } from '@/core/status/registry'
import { createStatusSource } from '@/core/status/createStatusSource'
import { t } from '@/i18n'

export type GnssSolverMode = 'post' | 'realtime'
export type SolverMessageChannel = 'solution' | 'log'

function createPositionHistory() {
  return new NumericEpochStore(
    [
      'E',
      'N',
      'U',
      'QUALITY',
      'DATE',
      'LATITUDE',
      'LONGITUDE',
      'HEIGHT',
      'RTK_QUALITY',
      'SATELLITES',
      'AGE',
      'RATIO',
    ],
    { valuePrecision: 'float64' },
  )
}

export function createGnssSolverSession() {
  const runId = ref('')
  const mode = ref<GnssSolverMode>('post')
  const channel = ref<SolverMessageChannel>('solution')
  const timeline = createFileTimeline()
  const solutionConsole = useConsole(false, timeline)
  const logConsole = useConsole(false, timeline)
  const consoles = { solution: solutionConsole, log: logConsole }
  const epochs = ref(0)
  const qualityCounts = ref<Record<number, number>>({})
  const latest = shallowRef<RtkSolution | null>(null)
  // A status-only legacy row advances the file even though it has no position.
  let lastEpochTime = ''
  const currentSolution = shallowRef<RtkSolution | null>(null)
  const playbackSpeed = ref(1)
  const deviationPoints = shallowRef<Array<[number, number, number]>>([])
  const mapTrackPoints = shallowRef<Array<[number, number, number]>>([])
  const positionEpochHistory = shallowRef(createPositionHistory())
  const attitude = createGnssAttitude(() => ({
    counts: satelliteCountEpochHistory.value,
    positions: positionEpochHistory.value,
    heightField: 'HEIGHT',
  }))
  const mapPositionEpochHistory = new NumericEpochStore(
    ['LONGITUDE', 'LATITUDE', 'QUALITY', 'UTC_TIME', 'HEIGHT'],
    { valuePrecision: 'float64' },
  )
  const speedEpochHistory = shallowRef(new NumericEpochStore(['SPEED', 'QUALITY']))
  const satelliteCountEpochHistory = shallowRef(new NumericEpochStore(['SATS_USED', 'QUALITY']))
  const satelliteCountSource = ref<'gga' | 'rtklib-pos'>('gga')
  // Solver results contain solution records, not receiver satellite snapshots.
  // Keep these stores isolated even when the receiver workspace has GSV data.
  const satelliteSnrData = shallowRef<SatelliteDetailSample[]>([])
  const satelliteEpochHistory = shallowRef(new SatelliteEpochStore())
  const snrHistory = shallowRef(new SnrHistoryStore())
  const hasGsvData = ref(false)
  const mapState = reactive({
    status: { latitude: '' as number | string, longitude: '' as number | string, quality: 0 },
    trackResetToken: 0,
  })
  const emptyPosition = () => ({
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
  const currentData: GnssDisplayContext['data']['currentData'] = ref(emptyPosition())
  let frame: ReturnType<typeof createLocalFrame> | undefined
  let parser = new RtkSolutionParser()
  let messageParser = new RtkSolutionParser()
  const messageClock = new NumericEpochStore(['ROW'])
  let messageElapsed = 0
  const buffer = new TextLines()
  const nmeaParser = new NmeaStreamParser()
  const nmeaPositions = new NmeaRtkSolutionParser()

  function clearSatelliteCountHistory(): void {
    satelliteCountEpochHistory.value.clear()
    triggerRef(satelliteCountEpochHistory)
  }

  function clearSatelliteEpochHistory(): void {
    satelliteEpochHistory.value.clear()
    snrHistory.value.clear()
    triggerRef(satelliteEpochHistory)
    triggerRef(snrHistory)
  }

  function clearData(): void {
    timeline.clearTimeline()
    attitude.clear()
    frame = undefined
    epochs.value = 0
    qualityCounts.value = {}
    latest.value = null
    lastEpochTime = ''
    currentSolution.value = null
    deviationPoints.value = []
    mapTrackPoints.value = []
    positionEpochHistory.value = createPositionHistory()
    mapPositionEpochHistory.clear()
    speedEpochHistory.value = new NumericEpochStore(['SPEED', 'QUALITY'])
    clearSatelliteCountHistory()
    clearSatelliteEpochHistory()
    satelliteCountSource.value = 'gga'
    satelliteSnrData.value = []
    hasGsvData.value = false
    currentData.value = emptyPosition()
    mapState.status = { latitude: '', longitude: '', quality: 0 }
    mapState.trackResetToken++
  }

  function begin(
    id: string,
    nextMode: GnssSolverMode,
    options: RtkSolutionParserOptions & { nmea?: boolean } = {},
  ): void {
    runId.value = id
    mode.value = nextMode
    channel.value = 'solution'
    timeline.clearTimeline()
    clearData()
    attitude.setLive(nextMode === 'realtime')
    solutionConsole.clearMessages()
    logConsole.clearMessages()
    parser = new RtkSolutionParser(options)
    messageParser = new RtkSolutionParser(options)
    messageClock.clear()
    messageElapsed = 0
    solutionConsole.beginFileReplayMessages()
    solutionConsole.setFileReplayElapsedResolver((line) => {
      if (line.trimStart().startsWith('$')) return null
      const point = messageParser.addLine(line)
      const time = point?.time ?? messageParser.lastGap?.time
      if (time) {
        const index = messageClock.append(time, { ROW: 0 }, { replaceLast: true })
        messageElapsed = messageClock.getElapsedTime(index)
      }
      return messageElapsed
    })
    buffer.reset()
    nmeaParser.clear()
    nmeaPositions.reset()
  }

  function appendSolution(
    solution: RtkSolution,
    source: 'gga' | 'rtklib-pos',
    satelliteCount: number | null = solution.satellites,
  ): void {
    if (
      !Number.isFinite(solution.latitude) ||
      !Number.isFinite(solution.longitude) ||
      Math.abs(solution.latitude) > 90 ||
      Math.abs(solution.longitude) > 180
    )
      return
    epochs.value++
    qualityCounts.value[solution.quality] = (qualityCounts.value[solution.quality] ?? 0) + 1
    latest.value = solution
    lastEpochTime = solution.time
    currentSolution.value = solution
    const quality = rtkQualityToGnssQuality(solution.quality)
    satelliteCountSource.value = source
    satelliteCountEpochHistory.value.append(
      solution.time,
      { SATS_USED: satelliteCount, QUALITY: quality },
      { replaceLast: true },
    )
    if (solution.quality === 0 || (!quality && !solution.movingBase)) return clearCurrentFix()
    frame ??= createLocalFrame(solution)
    const [east, north, up] = attitude.appendSolution(solution, quality) ?? frame.project(solution)
    positionEpochHistory.value.append(solution.time, {
      E: east,
      N: north,
      U: up,
      QUALITY: quality,
      DATE:
        Date.UTC(
          Number(solution.time.slice(0, 4)),
          Number(solution.time.slice(5, 7)) - 1,
          Number(solution.time.slice(8, 10)),
        ) / 86_400_000,
      LATITUDE: solution.latitude,
      LONGITUDE: solution.longitude,
      HEIGHT: solution.height,
      RTK_QUALITY: solution.quality,
      SATELLITES: solution.satellites,
      AGE: solution.age,
      RATIO: solution.ratio,
    })
    mapPositionEpochHistory.append(solution.time, {
      LONGITUDE: solution.longitude,
      LATITUDE: solution.latitude,
      QUALITY: quality,
      UTC_TIME: rtkSolutionUtcTimeMs(solution),
      HEIGHT: solution.height,
    })
    deviationPoints.value.push([east, north, quality])
    mapTrackPoints.value.push([solution.longitude, solution.latitude, quality])
    updateCurrentPosition(solution, east, north, quality)
  }

  function updateCurrentPosition(
    solution: RtkSolution,
    east: number,
    north: number,
    quality: number,
  ): void {
    currentSolution.value = solution
    currentData.value = {
      ...emptyPosition(),
      time: solution.time,
      firstLatitude: frame?.origin.latitude ?? null,
      firstLongitude: frame?.origin.longitude ?? null,
      latitude: solution.latitude,
      longitude: solution.longitude,
      altitude: solution.height,
      enuE: east,
      enuN: north,
      satellites: solution.satellites,
      status: 'A',
      quality,
      date: solution.time.slice(0, 10),
      raw: solution.raw,
    }
    mapState.status = { latitude: solution.latitude, longitude: solution.longitude, quality }
  }

  function clearCurrentFix(): void {
    currentSolution.value = null
    currentData.value = emptyPosition()
    mapState.status = { latitude: '', longitude: '', quality: 0 }
  }

  function applyTimelineEpoch(index: number): void {
    const history = positionEpochHistory.value
    if (!latest.value || index < 0 || index >= history.length) return
    if (history.getValue('LATITUDE', index) === null) return clearCurrentFix()
    const date = new Date((history.getValue('DATE', index) ?? 0) * 86_400_000)
      .toISOString()
      .slice(0, 10)
      .replaceAll('-', '/')
    const orientation = attitude.history.value
    const mbIndex =
      orientation.length && attitude.source.value === 'mb'
        ? orientation.findNearestElapsedTime(
            history.getTimestamp(index) - orientation.getTimestamp(0),
          )
        : -1
    const movingBase =
      mbIndex >= 0 && orientation.getTimestamp(mbIndex) === history.getTimestamp(index)
        ? readMovingBase(orientation, mbIndex)
        : undefined
    const [sde, sdn, sdu, sdne, sdun, sdeu] = movingBase?.uncertainty ?? []
    const point: RtkSolution = {
      ...latest.value,
      movingBase,
      time: `${date} ${history.formatTime(index)}`,
      latitude: history.getValue('LATITUDE', index)!,
      longitude: history.getValue('LONGITUDE', index)!,
      height: history.getValue('HEIGHT', index)!,
      quality: history.getValue('RTK_QUALITY', index)!,
      satellites: history.getValue('SATELLITES', index),
      age: history.getValue('AGE', index),
      ratio: history.getValue('RATIO', index),
      sdn: sdn ?? null,
      sde: sde ?? null,
      sdu: sdu ?? null,
      sdne: sdne ?? null,
      sdeu: sdeu ?? null,
      sdun: sdun ?? null,
      raw: '',
    }
    updateCurrentPosition(
      point,
      history.getValue('E', index)!,
      history.getValue('N', index)!,
      history.getValue('QUALITY', index)!,
    )
  }

  function attachTimeline(): boolean {
    attitude.setLive(false)
    solutionConsole.endFileReplayMessages()
    return timeline.attachTimeline(positionEpochHistory.value, {
      mode: 'loaded',
      speed: playbackSpeed.value,
      applyEpoch: applyTimelineEpoch,
    })
  }

  function setPlaybackSpeed(speed: number): void {
    if (!Number.isFinite(speed) || speed <= 0) return
    playbackSpeed.value = speed
    timeline.setPlaybackSpeed(speed)
  }

  function append(text: string, id = runId.value): void {
    if (!text || id !== runId.value) return
    solutionConsole.addFileReplayData(text)
    // Inspect the actual stream: a config file can override the requested output format.
    for (const line of nmeaParser.push(text)) {
      const result = nmeaPositions.addLine(line)
      if (result) {
        const { solution: point, satelliteCount } = result
        appendSolution(point, 'gga', satelliteCount)
        // A late RMC/ZDA can complete the preceding GGA.
        const gga = point.raw
        if (gga !== line) attitude.observeNmea(line)
        attitude.observeNmea(gga, {
          time: point.time,
          latitude: point.quality ? point.latitude : null,
          longitude: point.quality ? point.longitude : null,
          altitude: point.height,
          quality: Number(gga.split(',')[6]),
          satellites: satelliteCount,
        })
      } else attitude.observeNmea(line)
    }
    const lines: string[] = []
    buffer.push(text, (line) => lines.push(line))
    for (const line of lines) {
      const solution = parser.addLine(line)
      if (solution) {
        appendSolution(solution, 'rtklib-pos')
        continue
      }
      const gap = parser.lastGap
      if (!gap) continue
      const { time, movingBase, quality } = gap
      lastEpochTime = time
      attitude.appendGap(time, movingBase)
      epochs.value++
      qualityCounts.value[quality] = (qualityCounts.value[quality] ?? 0) + 1
      satelliteCountSource.value = 'rtklib-pos'
      satelliteCountEpochHistory.value.append(time, {
        SATS_USED: movingBase.satellites,
        QUALITY: 0,
      })
      positionEpochHistory.value.append(time, { QUALITY: 0, RTK_QUALITY: quality })
      mapPositionEpochHistory.append(time, { QUALITY: 0 })
      clearCurrentFix()
    }
    attitude.publish()
    triggerRef(positionEpochHistory)
    triggerRef(deviationPoints)
    triggerRef(mapTrackPoints)
    triggerRef(satelliteCountEpochHistory)
  }

  function appendLog(text: string, id = runId.value): void {
    if (id === runId.value) logConsole.addMessage(text.replace(/\r\n|\r/g, '\n'))
  }

  const activeConsole = computed(() => consoles[channel.value])
  const displayConsole = {} as ConsoleState
  const templateConsole = solutionConsole as unknown as Record<string, unknown>
  for (const key of Object.keys(templateConsole)) {
    const value = templateConsole[key]
    if (typeof value === 'function') {
      Reflect.set(displayConsole, key, (...args: unknown[]) =>
        Reflect.get(activeConsole.value, key)(...args),
      )
    } else if (value && typeof value === 'object' && 'value' in value) {
      Reflect.set(
        displayConsole,
        key,
        computed({
          get: () => (Reflect.get(activeConsole.value, key) as Ref).value,
          set: (next) => {
            ;(Reflect.get(activeConsole.value, key) as Ref).value = next
          },
        }),
      )
    } else Reflect.set(displayConsole, key, value)
  }
  const display: GnssDisplayContext = {
    data: {
      deviationPoints,
      mapTrackPoints,
      mapPositionEpochHistory,
      currentData,
      positionEpochHistory,
      attitude,
      speedEpochHistory,
      clearData,
    },
    timeline,
    mapState,
    signals: {
      satelliteSnrData,
      snrHistory,
      satelliteEpochHistory,
      satelliteCountEpochHistory,
      hasGsvData,
      satelliteCountSource,
      clearSatelliteEpochHistory,
      clearSatelliteCountHistory,
    },
  }
  return {
    runId,
    mode,
    channel,
    epochs,
    qualityCounts,
    latest,
    get lastEpochTime() {
      return lastEpochTime
    },
    currentSolution,
    playbackSpeed,
    display,
    displayConsole,
    solutionConsole,
    logConsole,
    begin,
    reset(): void {
      runId.value = ''
      mode.value = 'post'
      channel.value = 'solution'
      clearData()
      solutionConsole.clearMessages()
      logConsole.clearMessages()
      buffer.reset()
      nmeaParser.clear()
      nmeaPositions.reset()
      parser = new RtkSolutionParser()
      messageParser = new RtkSolutionParser()
      messageClock.clear()
      messageElapsed = 0
    },
    append,
    appendLog,
    attachTimeline,
    setPlaybackSpeed,
  }
}

let session: ReturnType<typeof createGnssSolverSession> | undefined
export function useGnssSolverSession() {
  return (session ??= createGnssSolverSession())
}
export const gnssSolverSessionKey: InjectionKey<ReturnType<typeof createGnssSolverSession>> =
  Symbol('gnss-solver-session')

registerStatusSource(
  createStatusSource({
    id: 'gnsslib-solver',
    label: 'GNSS-Lib',
    match: (modules) => modules.has('gnsslib'),
    status: () => {
      const current = useGnssSolverSession()
      const point = current.currentSolution.value
      return point
        ? {
            epochs: current.epochs.value,
            solutionTime: point.time,
            latitude: point.latitude,
            longitude: point.longitude,
            height: point.height,
            solutionQ: point.quality,
            fixMode: t(
              point.quality >= 1 && point.quality <= 7
                ? `gnssLib.rtknavi.quality${point.quality}`
                : 'gnssLib.rtknavi.qualityOther',
            ),
          }
        : {}
    },
  }),
)
