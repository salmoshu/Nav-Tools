import { computed, reactive, ref, toRef, watch } from 'vue'
import { ElMessageBox } from 'element-plus'
import { ElMessage } from '@/components/appMessage'
import type { AppHandoffArtifact, AppHandoffFile } from '@/core/handoff/AppHandoff'
import { useApplicationSelector } from '@/composables/useApplicationSelector'
import { useNmea } from '@/composables/gnss/useNmea'
import { createGnssLiveHistory } from '@/composables/gnss/useGnssLiveHistory'
import { useGnssStore } from '@/stores/gnss'
import { useFileTimeline, type FileTimelineMode } from '@/composables/useFileTimeline'
import { useFlow } from '@/composables/flow/useFlow'
import { useConsole } from '@/composables/flow/useConsole'
import { useMotorCmd } from '@/composables/motor/useMotorCmd'
import { StreamFormatProbe } from '@/core/data/StreamFormatProbe'
import { IncomingDataRouter } from '@/core/data/IncomingDataRouter'
import { activeDataTransport } from '@/core/device/ActiveDataTransport'
import { getWindowsByIds } from '@/settings/config'
import {
  NetworkService,
  validateNetworkOptions,
  type NetworkConnectionOptions,
  type NetworkProtocol,
} from '@/core/network/NetworkService'
import { createBrowserIpcTransport } from '@/core/platform/IpcTransport'
import {
  SerialService,
  extractSerialPortPath,
  type SerialPortEntry,
  type SerialDataBits,
  type SerialParity,
  type SerialPortOptions,
  type SerialStopBits,
} from '@/core/serial/SerialService'
import emitter from '@/hooks/useMitt'
import { useMcapPlayer } from '@/composables/useMcapPlayer'
import { useGnssRaw } from '@/composables/useGnssRaw'
import {
  createMixedImport,
  clearMixedGnss,
  mixedFile,
  mixedSummary,
  mixedReady,
} from '@/composables/gnss/useMixedGnss'
import { openBinarySource } from '@/core/file/BinarySource'
import {
  MixedGnssParser,
  protocolBlock,
  solutionText,
  type MixedFrame,
} from '@/core/data/MixedGnss'
import { RecentInputFiles } from '@/core/file/RecentInputFiles'
import { mcapBasename } from '@/core/lidar/McapFileAccess'
import { mcapPartIndex } from '@/core/lidar/McapPartFamily'
import { JsonStorage } from '@/core/storage/JsonStorage'
import { useDataSourceManager } from '@/composables/useDataSourceManager'
import type { TextDataParser } from '@/core/data/DataSourceStorage'
import { createRecordRegex } from '@/core/data/TextRecordParser'
import { detectGnssTextParser } from '@/core/data/GnssTextFormat'
import { SolutionFileOrder } from '@/core/gnsslib/SolutionFileOrder'
import { isRnxFileName, rtcmBasename } from '@/core/gnssraw/RtcmFileAccess'
import { solveRtcmSppFile } from '@/core/gnss/RtcmSppFile'
import { RtcmSppSession, type SppBatch, type SppObservations } from '@/core/gnss/RtcmSppSession'
import {
  RtcmMessageStream,
  type RtcmConsoleMessage,
  type RtcmMessageRoute,
} from '@/core/gnss/RtcmMessages'
import {
  detectDataFormat,
  DETECTABLE_FORMATS,
  FORMAT_LABELS,
  isTextFormat,
  type DataFormat,
  type DetectableFormat,
  type FormatDetection,
} from '@/core/data/DataFormat'
import { useAutoFormatSettings } from '@/composables/useAutoFormatSettings'
import { FilePlaybackService, type FileReplayCheckpoint } from '@/core/file/FilePlaybackService'
import { TextFileStreamService } from '@/core/file/TextFileStreamService'
import { buildTextTimeline } from '@/core/file/TextEpochStore'
import { LogRecordingService } from '@/core/file/LogRecordingService'
import { t } from '@/i18n'

const {
  processRawData: addGnssData,
  processRtkLibPosData: addRtkLibPosData,
  clearData: clearGnssData,
  clearBuffer: clearGnssBuffer,
  beginBulkImport: beginGnssBulkImport,
  endBulkImport: endGnssBulkImport,
  rebuildMapTrackFromPositionHistory,
  rebuildDeviationFromPositionHistory,
  statusEpochHistory,
  applyTimelineEpoch,
} = useNmea()
const {
  addRawData: addFlowData,
  finishRawData: finishFlowData,
  initRawData: initFlowData,
  appendRecord: appendFlowRecord,
  clearRawData: clearFlowData,
  flowData,
} = useFlow()
const {
  addMessages: initFlowConsole,
  addMessage: addFlowConsole,
  finishMessages: finishFlowConsole,
  addRtcmMessages,
  addMixedFrame,
  beginFileReplayMessages,
  addFileReplayData,
  endFileReplayMessages,
  setFileReplayElapsedResolver,
  clearMessages: clearFlowConsole,
  dataFormat: flowDataFormat,
  regexPattern: flowRegexPattern,
  displayFormat: flowDisplayFormat,
} = useConsole(true) // 使用全局实例
const { convertByteArrayToJson } = useMotorCmd()
const { activeDataModes, applications, currentWindows, currentApplication, currentApplicationId } =
  useApplicationSelector()
const autoFormatSettings = useAutoFormatSettings()
const rtcmSppCaptureTime = ref('')
const useRtcmSppHere = () => currentApplicationId.value === 'gnss'

function isSppCompanion(name: string): boolean {
  return /\.tag$/i.test(name) || isRnxFileName(name)
}

function sppSelectionIndex(names: string[], kinds: DataFormat[]): number {
  if (!useRtcmSppHere()) return -1
  const index = names.findIndex((name, i) => kinds[i] === 'rtcm3' && !isSppCompanion(name))
  return index >= 0 && names.every((name, i) => i === index || isSppCompanion(name)) ? index : -1
}
const detectedFormats = reactive<
  Record<'file' | 'serial' | 'network', FormatDetection | undefined>
>({
  file: undefined,
  serial: undefined,
  network: undefined,
})
const formatAttempted = reactive({ file: false, serial: false, network: false })
function allowedFormats(): DetectableFormat[] {
  return autoFormatSettings.formatsFor(
    currentApplication.value?.id,
    currentApplication.value?.windowIds,
  )
}
function inspectFormat(
  bytes: Uint8Array,
  name: string,
  mode: DataFormat,
): FormatDetection | undefined {
  if (mode !== 'auto') return detectDataFormat(bytes, name, DETECTABLE_FORMATS)
  const allowed = allowedFormats()
  const matched = detectDataFormat(bytes, name, allowed)
  if (matched) return matched
  const disabled = detectDataFormat(bytes, name, DETECTABLE_FORMATS)
  return disabled && !allowed.includes(disabled.format)
    ? { ...disabled, disabled: true }
    : undefined
}
function effectiveFormat(source: 'file' | 'serial' | 'network'): DataFormat {
  const mode = dataSourceSettings[source].format
  const result = detectedFormats[source]
  return mode === 'auto'
    ? result?.candidate || (result && !allowedFormats().includes(result.format))
      ? 'raw'
      : (result?.format ?? 'raw')
    : mode
}
const ipc = createBrowserIpcTransport()
const serialService = new SerialService(ipc)
const networkService = new NetworkService(ipc)
const filePlaybackService = new FilePlaybackService(ipc)
const textFileStreamService = new TextFileStreamService(ipc)
const fileTimeline = useFileTimeline()
const gnssLiveHistory = createGnssLiveHistory({
  data: useNmea(),
  messages: useConsole(true),
  timeline: fileTimeline,
  generation: () => useGnssStore().trackResetToken,
})
const logRecordingService = new LogRecordingService(ipc)
const dataRouter = new IncomingDataRouter({
  appendGnss: (data, observations) =>
    appendGnssDataByParser(data, observations ? 'nmea' : activeDataParser.value, observations),
  appendRaw: addFlowConsole,
  appendPlot: (data) =>
    addFlowData(
      data,
      activeDataParser.value === 'rtklib-pos' ? 'raw' : activeDataParser.value,
      activeRegexPattern.value,
    ),
  decodeMotorHex: convertByteArrayToJson,
})
const { settings: dataSourceSettings, saveSettings: saveDataSourceSettings } =
  useDataSourceManager()

const isWindowActive = (windowId: string) =>
  currentWindows.value.some((windowDefinition) => windowDefinition.id === windowId)

const loadTextIntoActiveWindows = (content: string) => {
  let handled = false
  if (
    isWindowActive('plot') ||
    activeDataModes.value.includes('flow') ||
    activeDataModes.value.includes('motor')
  ) {
    // .csv 文件按 CSV 表头解析（首行表头作为字段 key），与解析器下拉选择解耦
    const parser = activeDataParser.value === 'rtklib-pos' ? 'raw' : activeDataParser.value
    initFlowData(content, parser, activeRegexPattern.value)
    handled = true
  }
  if (isWindowActive('raw-messages')) {
    initFlowConsole(content)
    handled = true
  }
  // GNSS 应用或选择 NMEA 格式的任意应用，都把加载文本送入 GNSS 解析管线，
  // 否则轨迹与 Status View 会空白、只有 raw-messages 面板能看到导入内容。
  // 与重播路径保持一致：先清空旧轨迹再解析，保证导入数据干净可见。
  if (isGnssSolutionParser(activeDataParser.value)) {
    clearGnssData()
    appendGnssDataByParser(content)
    handled = true
  }
  return handled
}

// 串口配置
const serialPort = toRef(dataSourceSettings.serial, 'port')
const serialBaudRate = toRef(dataSourceSettings.serial, 'baudRate')
const serialDataBits = toRef(dataSourceSettings.serial, 'dataBits')
const serialStopBits = toRef(dataSourceSettings.serial, 'stopBits')
const serialParity = toRef(dataSourceSettings.serial, 'parity')
const serialRts = toRef(dataSourceSettings.serial, 'rts')
const serialDtr = toRef(dataSourceSettings.serial, 'dtr')
const serialAdvanced = toRef(dataSourceSettings.serial, 'advanced')

// 网络配置
const networkProtocol = toRef(dataSourceSettings.network, 'protocol')
const networkIp = toRef(dataSourceSettings.network, 'host')
const networkPort = toRef(dataSourceSettings.network, 'port')
const networkLoop = toRef(dataSourceSettings.network, 'loop')

// 文件配置
const filePath = toRef(dataSourceSettings.file, 'path')
watch(filePath, () => {
  rtcmSppCaptureTime.value = ''
})
const fileTimeTag = toRef(dataSourceSettings.file, 'timeTag')
const fileReplaySpeed = toRef(dataSourceSettings.file, 'replaySpeed')
const fileStartOffset = toRef(dataSourceSettings.file, 'startOffset')
const fileSampleInterval = toRef(dataSourceSettings.file, 'sampleIntervalMs')
const filePositionBytes = toRef(dataSourceSettings.file, 'filePositionBytes')
// 持久化的当前数据源类型（serial/network/file），供应用连接总览等只读消费
const activeSource = toRef(dataSourceSettings, 'activeSource')
const selectedFiles = ref<File[]>([])
const selectedPaths = ref<string[]>([])
const selectedFile = computed(() => selectedFiles.value[0] ?? null)
const selectedFilePath = ref('')
// 文件输入按扩展名自适应分发：.mcap 走 LiDAR 时间轴，以下文本类型走文本解析器
const fileIsMcap = computed(() => effectiveFormat('file') === 'mcap')
const fileIsRtcmSpp = computed(() => useRtcmSppHere() && effectiveFormat('file') === 'rtcm3')
// 输入路径是板上轮转分片(part_N.mcap)时,确认后自动补齐同目录整族分片
const fileIsMcapPartSlice = computed(
  () => mcapPartIndex(mcapBasename(filePath.value)) !== undefined,
)
const selectedFileCount = computed(() =>
  selectedFilePath.value === filePath.value.trim()
    ? selectedFiles.value.length || selectedPaths.value.length
    : 0,
)
const serialPorts = ref<SerialPortEntry[]>([])
const logRecordingActive = ref(false)
const logRecordingPending = ref(false)
const logRecordingPath = ref('')
const recordingHandoff = ref<AppHandoffArtifact | null>(null)
let recordingDraft:
  | {
      path: string
      producerAppId: string
      runId: string
      format: TextDataParser | 'rtcm3' | 'nmea-rtcm3'
      regexPattern?: string
    }
  | undefined
// const fileContent = ref("");

// 创建全局设备变量，connected值：null(无设备)、true(有设备已连接)、false(有设备未连接)
const globalDevice = ref<{
  type?: 'serial' | 'network' | 'file'
  path?: string
  baudRate?: number
  dataBits?: number
  stopBits?: number
  parity?: string
  rts?: boolean
  dtr?: boolean
  protocol?: NetworkProtocol
  host?: string
  port?: number
  connecting?: boolean
  connected: null | boolean
}>({ connected: null })
const fileInputLoading = ref(false)
let workspaceDataGeneration = 0
let pendingSerialOpen: Promise<number> | undefined
let pendingDeviceClose: Promise<void> | undefined
let serialOpenAttempt = 0

watch(
  () => globalDevice.value.type,
  (type) => {
    if (type === 'file') gnssLiveHistory.discard()
  },
  { flush: 'sync' },
)

watch(fileReplaySpeed, (speed) => fileTimeline.setPlaybackSpeed(speed), { immediate: true })
watch(fileTimeline.playing, (playing) => {
  if (globalDevice.value.type === 'file' && fileTimeline.active.value) {
    globalDevice.value.connected = playing
  }
})

const deviceConnected = computed(() => {
  return globalDevice.value.connected === true
})

// 连接尝试进行中（点击开关到成功/失败之间），用于工具栏即时 pending 反馈
const deviceConnecting = computed(() => {
  return globalDevice.value.connecting === true
})

const logRecordingAvailable = computed(
  () =>
    !logRecordingPending.value &&
    (logRecordingActive.value ||
      (deviceConnected.value &&
        !deviceConnecting.value &&
        (globalDevice.value.type === 'serial' || globalDevice.value.type === 'network'))),
)

const dataFormatSession = computed(() => ({
  source: activeSource.value,
  format: effectiveFormat(activeSource.value),
  attempted: formatAttempted[activeSource.value],
  detected: detectedFormats[activeSource.value],
}))

const activeDataParser = computed<TextDataParser>(() => {
  const type = globalDevice.value.type
  if (type === 'serial' || type === 'network' || type === 'file') {
    const format = effectiveFormat(type)
    if (format === 'nmea-rtcm3' || (format === 'rtcm3' && useRtcmSppHere())) return 'nmea'
    return isTextFormat(format) ? format : 'raw'
  }
  return 'raw'
})

const activeMessageFormat = computed(() => {
  const source = globalDevice.value.type
  if (source && effectiveFormat(source) === 'rtcm3' && useRtcmSppHere()) return 'rtcm3'
  const parser = activeDataParser.value
  return parser === 'raw' || parser === 'rtklib-pos' ? 'none' : parser
})

function isGnssSolutionParser(parser: TextDataParser): boolean {
  return parser === 'nmea' || parser === 'rtklib-pos'
}

function appendGnssDataByParser(
  data: string,
  parser = activeDataParser.value,
  observations?: SppObservations,
): void {
  if (parser === 'rtklib-pos') addRtkLibPosData(data)
  else addGnssData(data, observations)
}

function liveGnssContext():
  | {
      key: string
      parser: 'nmea' | 'rtklib-pos'
      captureTextMessages: boolean
    }
  | undefined {
  const device = globalDevice.value
  if (device.type !== 'serial' && device.type !== 'network') return undefined
  const configured = activeDataParser.value
  if (!isGnssSolutionParser(configured)) return undefined
  const parser = configured === 'rtklib-pos' ? 'rtklib-pos' : 'nmea'
  const format = effectiveFormat(device.type)
  const key = JSON.stringify([
    device.type,
    device.path,
    device.baudRate,
    device.dataBits,
    device.stopBits,
    device.parity,
    device.protocol,
    device.host,
    device.port,
    format,
    parser,
  ])
  return { key, parser, captureTextMessages: format !== 'rtcm3' && format !== 'nmea-rtcm3' }
}

function beginLiveGnssHistory(): void {
  const type = globalDevice.value.type
  if (
    (type === 'serial' || type === 'network') &&
    dataSourceSettings[type].format === 'auto' &&
    !detectedFormats[type]
  )
    return
  const context = liveGnssContext()
  if (context) gnssLiveHistory.start(context.key, context.parser, context.captureTextMessages)
  else gnssLiveHistory.discard()
}

function stopLiveGnssHistory(): void {
  const stopped = sppStreamDrain
    ? sppStreamDrain.then(() => (sppStream ? false : gnssLiveHistory.stop()))
    : gnssLiveHistory.stop()
  void stopped.catch((error) => {
    ElMessage({
      message: t('data.dataLoadFailed', {
        error: error instanceof Error ? error.message : String(error),
      }),
      type: 'error',
      placement: 'bottom-right',
      offset: 50,
    })
  })
}

let streamMixed: MixedGnssParser | undefined
let mixedStreamRaw = false
const streamProbe = new StreamFormatProbe({
  detect: (bytes) => inspectFormat(bytes, '', 'auto'),
  acceptsMixed: () => allowedFormats().includes('nmea-rtcm3'),
  detected(source, result) {
    detectedFormats[source] = result
    formatAttempted[source] = true
  },
  resolved(source, result, blocks, text) {
    if (globalDevice.value.type !== source) return
    formatAttempted[source] = true
    if (
      result &&
      !result.disabled &&
      !result.candidate &&
      (result.format === 'rtcm3' || result.format === 'nmea-rtcm3')
    ) {
      if (recordingDraft) recordingDraft.format = result.format
      streamDecodedText = undefined
      if (result.format === 'nmea-rtcm3') {
        beginMixedStream(source)
        for (const block of blocks) appendMixedStream(block)
      } else {
        beginRtcmStream(source)
        for (const block of blocks) appendRtcmStream(block)
      }
    } else {
      beginLiveGnssHistory()
      if (recordingDraft) recordingDraft.format = activeDataParser.value
      for (const { display, decoded } of text) routeIncomingData(display, decoded)
    }
  },
})
let streamDecodedText: string | undefined
let streamDecoder = new TextDecoder()
let streamRawSeen = false
let streamRtcm: 'raw' | 'spp' | undefined
let streamRtcmMessages: RtcmMessageStream | undefined
let sppStream: RtcmSppSession | undefined
let sppStreamDrain: Promise<void> | undefined

function consumeSppBatch(session: RtcmSppSession, batch: SppBatch): void {
  if (sppStream !== session) return
  if (!batch.nmea) return
  if (globalDevice.value.connected === true)
    routeIncomingData(batch.nmea, batch.nmea, batch.observations, 'spp')
  else {
    gnssLiveHistory.append(batch.nmea)
    addGnssData(batch.nmea, batch.observations)
  }
}

function failSppStream(session: RtcmSppSession, error: unknown): void {
  if (sppStream !== session) return
  sppStream = undefined
  session.close()
  ElMessage.error(t('data.dataLoadFailed', { error: String(error) }))
}

function beginRtcmStream(source: 'serial' | 'network'): void {
  if (!useRtcmSppHere()) {
    streamRtcm = 'raw'
    useGnssRaw().startStream(globalDevice.value.path ?? source)
    return
  }
  streamRtcm = 'spp'
  streamRtcmMessages = new RtcmMessageStream()
  beginLiveGnssHistory()
  try {
    const session = new RtcmSppSession()
    sppStream = session
    void session.request({ type: 'start' }).catch((error) => failSppStream(session, error))
  } catch (error) {
    ElMessage.error(t('data.dataLoadFailed', { error: String(error) }))
  }
}

function appendRtcmStream(bytes: Uint8Array): void {
  if (streamRtcm === 'raw') useGnssRaw().appendStream(bytes)
  if (streamRtcmMessages) routeLiveRtcmMessages(streamRtcmMessages.push(bytes))
  const session = sppStream
  if (streamRtcm !== 'spp' || !session) return
  void session
    .request({ type: 'push', bytes: new Uint8Array(bytes).buffer })
    .then((batch) => consumeSppBatch(session, batch))
    .catch((error) => failSppStream(session, error))
}

function routeLiveRtcmMessages(records: RtcmConsoleMessage[]): void {
  if (records.length === 0) return
  if (isWindowActive('raw-messages')) addRtcmMessages(records)
  ipc.send('broadcast-incoming-data', '', undefined, records)
}

function beginMixedStream(source: 'serial' | 'network') {
  streamMixed = new MixedGnssParser()
  mixedStreamRaw =
    currentApplicationId.value === 'gnssraw' ||
    currentWindows.value.some((w) => w.id.startsWith('gnssraw-'))
  if (mixedStreamRaw)
    useGnssRaw().startStream(globalDevice.value.path ?? source, streamMixed.summary)
  beginLiveGnssHistory()
}

function appendMixedStream(bytes?: Uint8Array) {
  if (!streamMixed) return
  const frames: MixedFrame[] = []
  const collect = (frame: MixedFrame) => frames.push(frame)
  if (bytes) streamMixed.push(bytes, collect)
  else streamMixed.finish(collect)
  if (!frames.length) return
  mixedSummary.value = { ...streamMixed.summary }
  if (isWindowActive('raw-messages')) for (const frame of frames) addMixedFrame(frame)
  ipc.send('broadcast-incoming-data', '', undefined, { mixed: frames })
  const text = solutionText(frames)
  if (text) routeIncomingData(text, text, undefined, 'mixed')
  if (mixedStreamRaw) {
    const rtcm = protocolBlock(frames, 'rtcm3')
    if (rtcm.length) useGnssRaw().appendStream(rtcm)
  }
}

function resetStreamDetection(): void {
  streamProbe.reset()
  streamMixed = undefined
  mixedStreamRaw = false
  streamDecodedText = undefined
  streamDecoder = new TextDecoder()
  streamRawSeen = false
  const previousSpp = sppStream
  sppStream = undefined
  sppStreamDrain = undefined
  previousSpp?.close()
  streamRtcm = undefined
  streamRtcmMessages = undefined
}

function beginStreamDetection(source: 'serial' | 'network'): void {
  const previous = detectedFormats[source]
  let resumed = false
  clearMixedGnss()
  resetStreamDetection()
  if (
    dataSourceSettings[source].format === 'auto' &&
    previous &&
    (previous.format === 'nmea' || previous.format === 'rtklib-pos')
  ) {
    const context = liveGnssContext()
    if (context && gnssLiveHistory.matches(context.key)) {
      beginLiveGnssHistory()
      resumed = true
    }
  }
  if (!resumed && dataSourceSettings[source].format === 'auto') {
    gnssLiveHistory.discard()
    fileTimeline.clearTimeline()
    clearGnssData()
  }
  detectedFormats[source] = undefined
  formatAttempted[source] = false
  if (dataSourceSettings[source].format === 'auto') {
    streamProbe.begin(source)
  } else if (dataSourceSettings[source].format === 'nmea-rtcm3') {
    beginMixedStream(source)
    formatAttempted[source] = true
  } else if (dataSourceSettings[source].format === 'rtcm3') {
    beginRtcmStream(source)
    formatAttempted[source] = true
  }
}
function finishStreamDetection(): void {
  streamProbe.finish()
  if (streamMixed) {
    appendMixedStream()
    if (mixedStreamRaw) useGnssRaw().stopStream()
    streamMixed = undefined
    mixedStreamRaw = false
  }
  if (streamRtcmMessages) routeLiveRtcmMessages(streamRtcmMessages.finish())
  streamRtcmMessages = undefined
  if (streamRtcm === 'raw') useGnssRaw().stopStream()
  else if (streamRtcm === 'spp' && sppStream) {
    const session = sppStream
    const task = session
      .request({ type: 'finish' })
      .then((batch) => consumeSppBatch(session, batch))
      .catch((error) => failSppStream(session, error))
      .finally(() => {
        if (sppStream === session) sppStream = undefined
        if (sppStreamDrain === task) sppStreamDrain = undefined
        session.close()
      })
    sppStreamDrain = task
  }
  finishFlowData()
  finishFlowConsole()
  streamRtcm = undefined
}
function inspectStreamBytes(source: 'serial' | 'network', bytes: Uint8Array): void {
  if (globalDevice.value.type !== source || globalDevice.value.connected !== true || !bytes.length)
    return
  if (streamMixed) {
    appendMixedStream(bytes)
    return
  }
  if (streamRtcm) {
    appendRtcmStream(bytes)
    return
  }
  streamProbe.push(bytes, streamRawSeen)
}
function receiveStreamText(source: 'serial' | 'network', data: string): void {
  if (globalDevice.value.type !== source || globalDevice.value.connected !== true) return
  const decoded = streamDecodedText ?? data
  streamDecodedText = undefined
  if (streamRtcm || streamMixed) return
  if (!streamProbe.finished) {
    streamProbe.queue(data, decoded)
    // Browser/test transports can supply text without the native byte channel.
    if (!streamRawSeen) inspectStreamBytes(source, new TextEncoder().encode(data))
    return
  }
  routeIncomingData(data, decoded)
}
ipc.on('source-data-bytes', (_event, source, data, id) => {
  if ((source !== 'serial' && source !== 'network') || !(data instanceof Uint8Array)) return
  const inbox = source === 'serial' ? serialService.inbox : networkService.inbox
  inbox.receive(id, data.length, () => {
    if (globalDevice.value.type !== source || globalDevice.value.connected !== true) return
    streamRawSeen = true
    // Camera responses can coalesce several TCP chunks. Never queue unmatched display strings.
    if (!streamRtcm && !streamMixed && flowDisplayFormat.value === 'hex')
      streamDecodedText = streamDecoder.decode(data, { stream: true })
    inspectStreamBytes(source, data)
  })
})
watch(
  () => `${currentApplication.value?.id ?? ''}:${allowedFormats().join(',')}`,
  () => {
    const source = globalDevice.value.type
    if ((source !== 'serial' && source !== 'network') || globalDevice.value.connected !== true)
      return
    if (streamRtcm && (streamRtcm === 'spp') !== useRtcmSppHere()) {
      finishStreamDetection()
      beginStreamDetection(source)
      return
    }
    if (dataSourceSettings[source].format !== 'auto') return
    const result = detectedFormats[source]
    if (result && !result.candidate && !result.disabled && allowedFormats().includes(result.format))
      return
    if (!streamProbe.finished) return
    finishStreamDetection()
    beginStreamDetection(source)
  },
)

const activeRegexPattern = computed(() => {
  if (globalDevice.value.type === 'serial') return dataSourceSettings.serial.regexPattern
  if (globalDevice.value.type === 'network') return dataSourceSettings.network.regexPattern
  if (globalDevice.value.type === 'file') return dataSourceSettings.file.regexPattern
  return dataSourceSettings.file.regexPattern
})

// 切换到文件输入也会使主进程中的注入目标失效，避免继续向上一次的设备发送差分数据。
watch(
  [() => globalDevice.value.type, () => dataSourceSettings.activeSource],
  ([type, source]) => {
    if (type === 'file' || source === 'file')
      void ipc
        .invoke('data-injection-clear-target', activeDataTransport.connectionId)
        .catch(() => undefined)
  },
  { flush: 'sync' },
)

watch(
  [activeMessageFormat, activeRegexPattern],
  ([format, regexPattern]) => {
    flowDataFormat.value = format
    flowRegexPattern.value = regexPattern
  },
  { immediate: true },
)

function currentSerialOptions(): SerialPortOptions | undefined {
  const device = globalDevice.value
  if (
    device.type !== 'serial' ||
    !device.path ||
    !device.baudRate ||
    !device.dataBits ||
    !device.stopBits ||
    !device.parity
  )
    return undefined

  return {
    path: device.path,
    baudRate: device.baudRate,
    dataBits: device.dataBits as SerialDataBits,
    stopBits: device.stopBits as SerialStopBits,
    parity: device.parity as SerialParity,
    rts: device.rts ?? dataSourceSettings.serial.rts,
    dtr: device.dtr ?? dataSourceSettings.serial.dtr,
  }
}

function currentNetworkOptions(): NetworkConnectionOptions | undefined {
  const device = globalDevice.value
  if (device.type !== 'network' || !device.protocol || !device.host || !device.port)
    return undefined
  return {
    protocol: device.protocol,
    host: device.host,
    port: device.port,
  }
}

// NETWORK 自动重连（loop 开关）：失败或断线后按固定间隔重试，
// 手动关闭/移除设备或关闭 loop 时取消调度
const NETWORK_RECONNECT_DELAY_MS = 3000
let networkReconnectTimer: ReturnType<typeof setTimeout> | null = null
// 「连接中点击开关 = 终止连接」的取消标记: 令 open() 的失败回调静默
let networkConnectCancelled = false

function cancelNetworkReconnect(): void {
  if (networkReconnectTimer) {
    clearTimeout(networkReconnectTimer)
    networkReconnectTimer = null
  }
}

function scheduleNetworkReconnect(): void {
  cancelNetworkReconnect()
  if (!networkLoop.value) return
  if (globalDevice.value.type !== 'network' || globalDevice.value.connected !== false) return
  networkReconnectTimer = setTimeout(() => {
    networkReconnectTimer = null
    if (
      networkLoop.value &&
      globalDevice.value.type === 'network' &&
      globalDevice.value.connected === false &&
      !globalDevice.value.connecting
    ) {
      openNetworkDevice()
    }
  }, NETWORK_RECONNECT_DELAY_MS)
}

// 连接尝试序号: 新尝试开启/用户取消时自增, 旧 promise 迟到的 then/catch 据此失效,
// 避免回写 connecting/connected 干扰当前状态（旧尝试被顶掉时会以「连接已取消」迟到拒绝）
let networkOpenAttempt = 0

function cancelNetworkConnect(): void {
  if (globalDevice.value.type !== 'network' || globalDevice.value.connecting !== true) return
  networkConnectCancelled = true
  networkOpenAttempt++
  globalDevice.value.connecting = false
  globalDevice.value.connected = false
  networkService.cancelPending().catch(() => undefined)
}

function openNetworkDevice(): void {
  const options = currentNetworkOptions()
  if (!options) return
  const device = globalDevice.value
  const attempt = ++networkOpenAttempt
  // 上一次取消的静默标记只属于那一次尝试, 新尝试开始即作废
  networkConnectCancelled = false
  // 点击后立即置为 connecting，工具栏马上给出 pending 反馈，
  // 避免失败时长时间无反应让用户误以为没点上
  globalDevice.value.connecting = true
  networkService
    .open(options, flowDisplayFormat.value)
    .then((connectionId) => {
      if (attempt !== networkOpenAttempt || globalDevice.value !== device) return
      beginStreamDetection('network')
      beginLiveGnssHistory()
      globalDevice.value.connecting = false
      globalDevice.value.connected = true
      activeDataTransport.activate('network', connectionId)
      if (networkService.inbox.activate(connectionId))
        ElMessage.warning(t('data.openBufferOverflow'))
    })
    .catch((error) => {
      if (attempt !== networkOpenAttempt) return
      globalDevice.value.connecting = false
      globalDevice.value.connected = false
      const message = error instanceof Error ? error.message : String(error)
      // 用户主动终止: 不提示、不进入循环重连调度。
      // close() 在连接建立前销毁 socket 也会以「连接已取消」结束 open(), 同样视为有意中断
      const cancelled =
        networkConnectCancelled || message.includes('已取消连接') || message.includes('连接已取消')
      if (cancelled) {
        networkConnectCancelled = false
        return
      }
      // 循环重连模式下连接失败属预期, 静默重试, 不再反复弹框
      if (!networkLoop.value) {
        ElMessage({
          message,
          type: 'error',
          placement: 'bottom-right',
          offset: 50,
        })
      }
      scheduleNetworkReconnect()
    })
}

function routeIncomingData(
  data: string,
  decodedData = data,
  observations?: SppObservations,
  route?: 'spp' | 'mixed',
): void {
  if (globalDevice.value.connected !== true) return
  if (globalDevice.value.type === 'serial' || globalDevice.value.type === 'network') {
    const context = liveGnssContext()
    if (context) {
      if (!gnssLiveHistory.receiving || !gnssLiveHistory.matches(context.key))
        gnssLiveHistory.start(context.key, context.parser, context.captureTextMessages)
      gnssLiveHistory.append(decodedData)
    } else if (gnssLiveHistory.receiving) gnssLiveHistory.discard()
  }
  dataRouter.route(data, {
    activeDataModes: gnssLiveHistory.receiving
      ? [...activeDataModes.value, 'gnss']
      : activeDataModes.value.filter((mode) => mode !== 'gnss'),
    activeWindowIds: currentWindows.value.map((windowDefinition) => windowDefinition.id),
    displayFormat: flowDisplayFormat.value === 'hex' ? 'hex' : 'ascii',
    dataParser: activeDataParser.value,
    gnssData: decodedData,
    observations,
    suppressRawMessages: route === 'spp' || route === 'mixed',
  })
  // 只有持有已配置设备的渲染进程（即主窗口）才把原始数据广播给独立窗口
  if (globalDevice.value.connected !== null) {
    ipc.send('broadcast-incoming-data', data, observations, route)
  }
}

/**
 * 将数据路由到指定独立窗口（用于 detached card window）
 */
export function routeDataToWindow(
  data: string,
  windowId: string,
  observations?: SppObservations,
  route?: RtcmMessageRoute,
): void {
  const windowDefinition = getWindowsByIds([windowId])[0]
  if (route && typeof route === 'object' && 'mixed' in route) {
    if (windowDefinition?.id === 'raw-messages')
      for (const frame of route.mixed) addMixedFrame(frame)
    return
  }
  if (Array.isArray(route)) {
    if (windowDefinition?.id === 'raw-messages') addRtcmMessages(route)
    return
  }
  dataRouter.route(data, {
    activeDataModes: [windowDefinition?.funcMode ?? 'general'],
    activeWindowIds: [windowId],
    displayFormat: 'ascii',
    dataParser: route === 'mixed' ? 'nmea' : activeDataParser.value,
    observations,
    suppressRawMessages: route === 'spp' || route === 'mixed',
  })
}

serialService.onData((data) => {
  receiveStreamText('serial', data)
})
networkService.onData((data) => {
  receiveStreamText('network', data)
})
filePlaybackService.onData((data) => {
  if (globalDevice.value.type === 'file') routeIncomingData(data)
})

serialService.onDisconnected((data) => {
  if (globalDevice.value.type !== 'serial' || globalDevice.value.path !== data.path) return
  finishStreamDetection()
  globalDevice.value.connected = false
  activeDataTransport.clear('serial')
  stopLiveGnssHistory()
  void serialService
    .listPorts()
    .then((ports) => {
      serialPorts.value = ports
    })
    .catch((error) => console.warn('刷新串口列表失败', error))
  ElMessage({
    message: t('data.serialDisconnected', { path: data.path }),
    type: 'warning',
    placement: 'bottom-right',
    offset: 50,
  })
})

networkService.onDisconnected((connection) => {
  const options = currentNetworkOptions()
  if (
    !options ||
    options.protocol !== connection.protocol ||
    options.host !== connection.host ||
    options.port !== connection.port
  )
    return

  finishStreamDetection()
  globalDevice.value.connected = false
  activeDataTransport.clear('network')
  stopLiveGnssHistory()
  // 循环重连模式下断线属预期, 静默重试
  if (!networkLoop.value) {
    ElMessage({
      message:
        connection.reason ||
        t('data.netDisconnected', { protocol: connection.protocol.toUpperCase() }),
      type: 'warning',
      placement: 'bottom-right',
      offset: 50,
    })
  }
  scheduleNetworkReconnect()
})

filePlaybackService.onStatus((status) => {
  if (globalDevice.value.type !== 'file' || globalDevice.value.path !== status.path) return

  if (status.state === 'playing') {
    globalDevice.value.connected = true
    // 每次（重新）开始播放都清空上一次的绘图数据，避免新旧轨迹叠加
    clearGnssBuffer()
    clearGnssData()
    clearFlowData()
    clearFlowConsole()
    return
  }

  globalDevice.value.connected = false
  if (status.state === 'error') {
    ElMessage({
      message: t('data.tsPlayFailed', { message: status.message ?? t('data.unknownError') }),
      type: 'error',
      placement: 'bottom-right',
      offset: 50,
    })
  }
})

logRecordingService.onStatus((status) => {
  logRecordingActive.value = status.state === 'recording'
  logRecordingPath.value = status.state === 'recording' ? status.path : ''

  if (status.state === 'recording') {
    recordingHandoff.value = null
    if (recordingDraft?.path !== status.path) {
      const producerAppId = currentApplicationId.value
      recordingDraft = producerAppId
        ? {
            path: status.path,
            producerAppId,
            runId: crypto.randomUUID(),
            format:
              globalDevice.value.type && effectiveFormat(globalDevice.value.type) === 'nmea-rtcm3'
                ? 'nmea-rtcm3'
                : globalDevice.value.type && effectiveFormat(globalDevice.value.type) === 'rtcm3'
                  ? 'rtcm3'
                  : activeDataParser.value,
            ...(activeDataParser.value === 'regex'
              ? { regexPattern: activeRegexPattern.value }
              : {}),
          }
        : undefined
    }
  } else if (status.state === 'stopped' && recordingDraft?.path === status.path) {
    const draft = recordingDraft
    recordingHandoff.value = {
      artifactId: crypto.randomUUID(),
      producerAppId: draft.producerAppId,
      runId: draft.runId,
      createdAt: new Date().toISOString(),
      kind: 'recording',
      files: [
        {
          path: draft.path,
          role: 'recording',
          format: draft.format,
          sizeBytes: 0,
          modifiedAt: new Date().toISOString(),
          ...(draft.regexPattern ? { regexPattern: draft.regexPattern } : {}),
        },
      ],
    }
    recordingDraft = undefined
  } else if (status.state === 'error') {
    recordingDraft = undefined
  }

  if (status.state === 'recording') {
    ElMessage({
      message: t('data.logRecordStart', { path: status.path }),
      type: 'success',
      placement: 'bottom-right',
      offset: 50,
    })
  } else if (status.state === 'stopped') {
    ElMessage({
      message: t('data.logSaved', { path: status.path }),
      type: 'success',
      placement: 'bottom-right',
      offset: 50,
    })
  } else {
    ElMessage({
      message: t('data.logRecordFailed', { message: status.message ?? t('data.unknownError') }),
      type: 'error',
      placement: 'bottom-right',
      offset: 50,
    })
  }
})

async function toggleLogRecording(): Promise<void> {
  if (!logRecordingAvailable.value) return
  logRecordingPending.value = true
  try {
    if (logRecordingActive.value) {
      await logRecordingService.stop()
      return
    }
    const connectionId = activeDataTransport.connectionId
    if (connectionId === undefined || activeDataTransport.current !== globalDevice.value.type)
      throw new Error(t('app.toolbar.recordSourceRequired'))
    await logRecordingService.start(connectionId, filePositionBytes.value)
  } catch (error) {
    ElMessage({
      message: t('data.logRecordOpFailed', {
        error: error instanceof Error ? error.message : String(error),
      }),
      type: 'error',
      placement: 'bottom-right',
      offset: 50,
    })
  } finally {
    logRecordingPending.value = false
  }
}

function yieldFileImport(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0))
}

type GnssTimelineReader = (
  onChunk: (chunk: string, observations?: SppObservations) => void,
  onProgress: (progress: number) => void,
) => Promise<void>

async function loadGnssTimelineSource(
  timelineMode: FileTimelineMode,
  readSource: GnssTimelineReader,
  parser?: 'nmea' | 'rtklib-pos',
  textMessages = true,
  mixed?: ReturnType<typeof createMixedImport>,
): Promise<void> {
  const generation = workspaceDataGeneration
  gnssLiveHistory.discard()
  const streamPlot = isWindowActive('plot')
  const configuredParser = activeDataParser.value
  // 每个文件都重新识别，避免上次自动保存的格式锁定后续文件。
  const autoDetectParser = !parser && dataSourceSettings.file.format === 'auto'
  const fallbackParser = configuredParser === 'rtklib-pos' ? 'rtklib-pos' : 'nmea'
  let parserOverride: TextDataParser | undefined =
    parser ?? (autoDetectParser ? undefined : configuredParser)
  let pendingDetectionText = ''
  const routeAuxiliaryText = (text: string) => {
    if (streamPlot) addFlowData(text)
    if (textMessages) addFileReplayData(text)
  }
  const appendChunk = (chunk: string, observations?: SppObservations) => {
    if (!chunk || generation !== workspaceDataGeneration) return
    if (autoDetectParser && !parserOverride) {
      pendingDetectionText += chunk
      const detected = detectGnssTextParser(pendingDetectionText)
      if (!detected && pendingDetectionText.length < 64 * 1024) {
        routeAuxiliaryText(chunk)
        return
      }
      parserOverride = detected ?? fallbackParser
      dataSourceSettings.file.parser = parserOverride
      saveDataSourceSettings()
      appendGnssDataByParser(pendingDetectionText, parserOverride)
      pendingDetectionText = ''
    } else {
      appendGnssDataByParser(chunk, parserOverride, observations)
    }
    routeAuxiliaryText(chunk)
  }

  fileTimeline.beginIndexing()
  globalDevice.value.connected = false
  clearGnssBuffer()
  clearGnssData()
  clearFlowData()
  clearFlowConsole()
  if (textMessages) beginFileReplayMessages()
  beginGnssBulkImport()

  try {
    const order = new SolutionFileOrder(appendChunk)
    await readSource(parser === 'nmea' ? appendChunk : (text) => order.push(text), (progress) => {
      if (generation === workspaceDataGeneration) fileTimeline.updateIndexingProgress(progress)
    })
    if (generation !== workspaceDataGeneration) return
    order.finish()
    if (pendingDetectionText) {
      parserOverride = detectGnssTextParser(pendingDetectionText) ?? fallbackParser
      dataSourceSettings.file.parser = parserOverride
      saveDataSourceSettings()
      appendGnssDataByParser(pendingDetectionText, parserOverride)
      pendingDetectionText = ''
    }
    appendGnssDataByParser('\n', parserOverride)
    routeAuxiliaryText('\n')
    // The timeline selects the current fix, not the end of the visible track.
    rebuildMapTrackFromPositionHistory()
    rebuildDeviationFromPositionHistory()
  } catch (error) {
    if (generation !== workspaceDataGeneration) return
    throw error
  } finally {
    if (generation === workspaceDataGeneration) {
      if (textMessages) endFileReplayMessages()
      endGnssBulkImport()
    }
  }

  const attached = fileTimeline.attachTimeline(mixed?.timeline ?? statusEpochHistory.value, {
    mode: timelineMode,
    speed: fileReplaySpeed.value,
    startElapsedMilliseconds: timelineMode === 'replay' ? fileStartOffset.value * 1000 : 0,
    applyEpoch: mixed
      ? (index: number) => {
          const statuses = statusEpochHistory.value
          if (statuses.length)
            applyTimelineEpoch(
              statuses.findNearestElapsedTime(mixed.timeline.measurementElapsed(index)),
            )
          if (mixedReady.value) mixed.seek(index)
        }
      : applyTimelineEpoch,
  })
  if (!attached) throw new Error(t('data.noGnssEpochs'))
  if (mixed) await mixed.showPage(fileTimeline.cursorIndex.value)
}

async function streamFileContent(
  file: File,
  onChunk: (chunk: string) => void,
  onProgress: (progress: number) => void,
  preserveByteOffsets = false,
): Promise<void> {
  const decoder = new TextDecoder('utf-8', { ignoreBOM: preserveByteOffsets })
  let processedBytes = 0
  let bytesSinceYield = 0

  if (typeof file.stream === 'function') {
    const reader = file.stream().getReader()
    for (;;) {
      const result = await reader.read()
      if (result.done) break
      onChunk(decoder.decode(result.value, { stream: true }))
      processedBytes += result.value.byteLength
      bytesSinceYield += result.value.byteLength
      onProgress(file.size <= 0 ? 0 : (processedBytes / file.size) * 100)
      if (bytesSinceYield >= 2 * 1024 * 1024) {
        bytesSinceYield = 0
        await yieldFileImport()
      }
    }
    onChunk(decoder.decode())
    return
  }

  const content = preserveByteOffsets ? decoder.decode(await file.arrayBuffer()) : await file.text()
  const chunkSize = 32 * 1024
  for (let offset = 0; offset < content.length; offset += chunkSize) {
    const chunk = content.slice(offset, offset + chunkSize)
    onChunk(chunk)
    onProgress(content.length === 0 ? 0 : ((offset + chunk.length) / content.length) * 100)
    bytesSinceYield += chunk.length
    if (bytesSinceYield >= 2 * 1024 * 1024) {
      bytesSinceYield = 0
      await yieldFileImport()
    }
  }
}

async function loadGnssTimelineFile(file: File, timelineMode: FileTimelineMode): Promise<void> {
  await loadGnssTimelineSource(timelineMode, (onChunk, onProgress) =>
    streamFileContent(file, onChunk, onProgress),
  )
}

async function loadGnssTimelinePath(path: string, timelineMode: FileTimelineMode): Promise<void> {
  await loadGnssTimelineSource(timelineMode, (onChunk, onProgress) =>
    textFileStreamService.read(path, { onChunk, onProgress }),
  )
}

/**
 * Build a paused text timeline from the RTKLIB time tags, or use the text's
 * sample clock if no sidecar is present. Playback starts in the toolbar.
 */
async function loadTextTimelineSource(
  readSource: GnssTimelineReader,
  options: {
    projectFlow?: boolean
    mode?: 'loaded' | 'replay'
    readCheckpoints?: () => Promise<readonly FileReplayCheckpoint[] | undefined>
  } = {},
): Promise<void> {
  const generation = workspaceDataGeneration
  fileTimeline.beginIndexing()
  globalDevice.value.connected = false
  clearFlowData()
  clearFlowConsole()
  beginFileReplayMessages()

  try {
    const checkpoints = await options.readCheckpoints?.()
    if (generation !== workspaceDataGeneration) return
    const chunks: string[] = []
    await readSource(
      (chunk) => {
        if (chunk && generation === workspaceDataGeneration) chunks.push(chunk)
      },
      (progress) => {
        if (generation === workspaceDataGeneration) fileTimeline.updateIndexingProgress(progress)
      },
    )
    if (generation !== workspaceDataGeneration) return
    const content = chunks.join('')

    const isCsv = activeDataParser.value === 'csv'
    const { store, records } = buildTextTimeline(content, {
      parser: isCsv ? 'csv' : activeDataParser.value,
      regexPattern: activeRegexPattern.value,
      sampleIntervalMs: fileSampleInterval.value,
      isCsv,
      checkpoints,
    })
    if (store.length === 0) throw new Error(t('data.noTextRecords'))

    // 控制台行与历元逐行对齐（仅计非空行，与 addFileReplayData 一致）
    setFileReplayElapsedResolver((line, lineIndex) =>
      lineIndex < store.length ? store.getElapsedTime(lineIndex) : null,
    )
    addFileReplayData(content)
    endFileReplayMessages()

    // 跨应用交接必须显式使用目标应用面板，不能读取导航前的来源应用上下文。
    const projectFlow =
      options.projectFlow ??
      (isWindowActive('plot') ||
        activeDataModes.value.includes('flow') ||
        activeDataModes.value.includes('motor'))
    let recordCursor = 0
    let appliedEpoch = -1
    const applyEpoch = (index: number) => {
      if (!projectFlow) return
      if (index < appliedEpoch) {
        clearFlowData()
        flowData.value.isBatchData = true
        recordCursor = 0
        appliedEpoch = -1
      }
      while (recordCursor < records.length && records[recordCursor].epochIndex <= index) {
        const { epochIndex, record } = records[recordCursor]
        appendFlowRecord({ ...record, time: store.getElapsedTime(epochIndex) / 1000 })
        appliedEpoch = epochIndex
        recordCursor += 1
      }
    }
    if (projectFlow) flowData.value.isBatchData = true

    const attached = fileTimeline.attachTimeline(store, {
      mode: options.mode ?? 'replay',
      speed: fileReplaySpeed.value,
      startElapsedMilliseconds: fileStartOffset.value * 1000,
      applyEpoch,
    })
    if (!attached) throw new Error(t('data.noTextRecords'))
  } catch (error) {
    if (generation !== workspaceDataGeneration) return
    setFileReplayElapsedResolver(null)
    endFileReplayMessages()
    throw error
  }
}

function loadTextTimeline(path: string): Promise<void> | null {
  const readSource: GnssTimelineReader | null =
    selectedFile.value && selectedFilePath.value === path
      ? (onChunk, onProgress) =>
          streamFileContent(selectedFile.value as File, onChunk, onProgress, !!window.ipcRenderer)
      : window.ipcRenderer
        ? (onChunk, onProgress) => textFileStreamService.read(path, { onChunk, onProgress })
        : null
  if (!readSource) return null
  return loadTextTimelineSource(readSource, { readCheckpoints: checkpointReader(path) })
}

function checkpointReader(path: string) {
  const positionBytes = filePositionBytes.value
  return window.ipcRenderer
    ? async () => {
        try {
          return (await filePlaybackService.readCheckpoints(path, positionBytes)) ?? undefined
        } catch (error) {
          if (isTimeTagMissingError(error)) return undefined
          throw error
        }
      }
    : undefined
}

/** time-tag 缺失/无效（纯文本文件没有伴生 .tag）时回落到样本时钟回放。 */
function isTimeTagMissingError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /ENOENT|TIMETAG|时间戳文件/i.test(message)
}

function prepareFileReplay(path: string): void {
  const generation = workspaceDataGeneration
  const gnss = isGnssSolutionParser(activeDataParser.value)
  const loadTimeline = gnss
    ? selectedFile.value && selectedFilePath.value === path
      ? loadGnssTimelineFile(selectedFile.value, 'replay')
      : window.ipcRenderer
        ? loadGnssTimelinePath(path, 'replay')
        : null
    : loadTextTimeline(path)

  if (!loadTimeline) {
    ElMessage.warning(t('data.reselectFile'))
    return
  }

  if (!gnss) {
    clearGnssBuffer()
    clearGnssData()
  }
  void filePlaybackService.stop()
  void loadTimeline.catch((error) => {
    if (generation !== workspaceDataGeneration || globalDevice.value.path !== path) return
    fileTimeline.clearTimeline()
    if (gnss) clearGnssData()
    globalDevice.value.connected = false
    ElMessage.error(
      t('data.tsPlayFailed', {
        message: error instanceof Error ? error.message : String(error),
      }),
    )
  })
}

/**
 * 设备管理组合式函数
 * 提供串口、网络和文件输入相关的状态和方法
 */
export function useDevice() {
  const isDragOver = ref(false)
  const mcapPlayer = useMcapPlayer()
  const gnssRaw = useGnssRaw()

  // 对话框状态
  const showInputDialog = ref(false)
  const activeTab = ref<'serial' | 'file' | 'network'>(dataSourceSettings.activeSource)
  const recentInputFilesStore = new RecentInputFiles(new JsonStorage(localStorage))
  let dataSourceSnapshot: typeof dataSourceSettings | undefined
  let dataSourceChangesCommitted = false

  const snapshotDataSourceSettings = (): typeof dataSourceSettings => ({
    version: 1,
    activeSource: dataSourceSettings.activeSource,
    serial: { ...dataSourceSettings.serial },
    file: { ...dataSourceSettings.file },
    network: { ...dataSourceSettings.network },
  })

  const restoreDataSourceSnapshot = () => {
    if (!dataSourceSnapshot) return
    dataSourceSettings.activeSource = dataSourceSnapshot.activeSource
    Object.assign(dataSourceSettings.serial, dataSourceSnapshot.serial)
    Object.assign(dataSourceSettings.file, dataSourceSnapshot.file)
    Object.assign(dataSourceSettings.network, dataSourceSnapshot.network)
  }

  const beginDataSourceEdit = () => {
    dataSourceSnapshot = snapshotDataSourceSettings()
    dataSourceChangesCommitted = false
  }

  watch(showInputDialog, (open) => {
    if (open) {
      if (!dataSourceSnapshot) beginDataSourceEdit()
      return
    }

    if (!dataSourceChangesCommitted) restoreDataSourceSnapshot()
    dataSourceSnapshot = undefined
  })

  const sourceParser = computed<TextDataParser>({
    get: () => {
      if (activeTab.value === 'serial') return dataSourceSettings.serial.parser
      if (activeTab.value === 'file') return dataSourceSettings.file.parser
      if (activeTab.value === 'network') return dataSourceSettings.network.parser
      return 'raw'
    },
    set: (parser) => {
      if (activeTab.value === 'serial') dataSourceSettings.serial.parser = parser
      if (activeTab.value === 'file') dataSourceSettings.file.parser = parser
      if (activeTab.value === 'network') dataSourceSettings.network.parser = parser
    },
  })

  const sourceFormat = computed<DataFormat>({
    get: () => dataSourceSettings[activeTab.value].format,
    set: (format) => {
      dataSourceSettings[activeTab.value].format = format
      if (isTextFormat(format)) sourceParser.value = format
    },
  })
  const sourceDetectedFormat = computed(() => {
    const result = detectedFormats[activeTab.value]
    return result && sourceFormat.value === 'auto'
      ? { ...result, disabled: !allowedFormats().includes(result.format) }
      : result
  })
  const sourceFormatAttempted = computed(() => formatAttempted[activeTab.value])
  let fileDetectionRevision = 0
  let fileProbeBytes = new Uint8Array()
  const detectSelectedFile = async (
    file?: File,
    path = filePath.value,
  ): Promise<FormatDetection | undefined> => {
    const revision = ++fileDetectionRevision
    const generation = workspaceDataGeneration
    try {
      const bytes = file
        ? new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer())
        : window.electronAPI?.dataFormatReadHead
          ? new Uint8Array(await window.electronAPI.dataFormatReadHead(path))
          : new Uint8Array()
      const result = inspectFormat(bytes, file?.name ?? path, dataSourceSettings.file.format)
      if (generation === workspaceDataGeneration && revision === fileDetectionRevision) {
        detectedFormats.file = result
        formatAttempted.file = true
        fileProbeBytes = bytes
      }
      return result
    } catch {
      if (generation === workspaceDataGeneration && revision === fileDetectionRevision) {
        detectedFormats.file = undefined
        formatAttempted.file = true
        fileProbeBytes = new Uint8Array()
      }
      return undefined
    }
  }
  const detectSelectionKinds = async (files: File[], paths: string[]): Promise<DataFormat[]> => {
    const mode = dataSourceSettings.file.format
    if (mode !== 'auto') return (files.length ? files : paths).map(() => mode)
    if (files.length)
      return Promise.all(
        files.map(async (file) => {
          const bytes = new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer())
          const result = inspectFormat(bytes, file.name, mode)
          return result?.disabled ? 'raw' : (result?.format ?? 'raw')
        }),
      )
    return Promise.all(
      paths.map(async (path) => {
        let bytes = new Uint8Array()
        try {
          if (window.electronAPI?.dataFormatReadHead)
            bytes = new Uint8Array(await window.electronAPI.dataFormatReadHead(path))
        } catch {
          /* The loader reports unreadable paths. */
        }
        const result = inspectFormat(bytes, path, mode)
        return result?.disabled ? 'raw' : (result?.format ?? 'raw')
      }),
    )
  }

  const sourceRegexPattern = computed({
    get: () => {
      if (activeTab.value === 'serial') return dataSourceSettings.serial.regexPattern
      if (activeTab.value === 'file') return dataSourceSettings.file.regexPattern
      if (activeTab.value === 'network') return dataSourceSettings.network.regexPattern
      return dataSourceSettings.file.regexPattern
    },
    set: (pattern: string) => {
      if (activeTab.value === 'serial') dataSourceSettings.serial.regexPattern = pattern
      if (activeTab.value === 'file') dataSourceSettings.file.regexPattern = pattern
      if (activeTab.value === 'network') dataSourceSettings.network.regexPattern = pattern
    },
  })

  // 下拉框选项数据
  const baudRates = [
    '9600',
    '12800',
    '19200',
    '38400',
    '57600',
    '115200',
    '230400',
    '460800',
    '921600',
  ]
  const dataBits = ['5', '6', '7', '8']
  const stopBits = ['1', '1.5', '2']
  const parities = [
    { label: t('data.parityNone'), value: 'none' },
    { label: t('data.parityOdd'), value: 'odd' },
    { label: t('data.parityEven'), value: 'even' },
  ]

  // 仅响应操作系统文件拖入；vuedraggable 等内部拖拽的 types 不含 Files，
  // 直接放行，避免误触发文件拖入遮罩并干扰内部拖拽排序
  const isFileDrag = (event: DragEvent): boolean =>
    event.dataTransfer?.types.includes('Files') ?? false

  // 拖拽事件处理函数
  const handleDragOver = (event: DragEvent) => {
    if (!isFileDrag(event)) return
    event.preventDefault() // 允许放置
    event.stopPropagation()
  }

  const handleDragEnter = (event: DragEvent) => {
    if (!isFileDrag(event)) return
    event.preventDefault()
    event.stopPropagation()
    isDragOver.value = true
  }

  const handleDragLeave = (event: DragEvent) => {
    if (!isFileDrag(event)) return
    event.preventDefault()
    event.stopPropagation()
    // 检查是否完全离开容器
    const relatedTarget = event.relatedTarget as HTMLElement
    if (
      !relatedTarget ||
      !event.currentTarget ||
      !(event.currentTarget as HTMLElement).contains(relatedTarget)
    ) {
      isDragOver.value = false
    }
  }

  const loadMixedSelection = async (
    path: string,
    primary: File | string,
    mode: FileTimelineMode,
    target = currentApplicationId.value,
  ): Promise<boolean> => {
    if (fileInputLoading.value) return false
    const generation = workspaceDataGeneration
    fileInputLoading.value = true
    const report = (error: unknown) =>
      ElMessage.error(
        t('data.dataLoadFailed', { error: error instanceof Error ? error.message : String(error) }),
      )
    try {
      if (globalDevice.value.type === 'serial' || globalDevice.value.type === 'network')
        await closeCurrDevice()
      if (generation !== workspaceDataGeneration) return false
      if (window.ipcRenderer) await filePlaybackService.stop()
      const source = await openBinarySource(primary)
      const checkpoints = await checkpointReader(path)?.()
      if (generation !== workspaceDataGeneration) return false
      clearMixedGnss()
      dataSourceSettings.activeSource = 'file'
      globalDevice.value = { type: 'file', path, connected: false }
      filePath.value = path
      saveDataSourceSettings()
      const name = typeof primary === 'string' ? rtcmBasename(path) : primary.name
      const input = { source, name, path: window.ipcRenderer ? path : undefined }
      mixedFile.value = input
      const windows =
        applications.value.find((app) => app.id === target)?.windowIds ??
        currentWindows.value.map((w) => w.id)
      const mixed = createMixedImport(input, {
        checkpoints,
        sampleInterval: fileSampleInterval.value,
        decodeRaw: target === 'gnssraw' || windows.some((id) => id.startsWith('gnssraw-')),
        showMessages: windows.includes('raw-messages'),
        onError: report,
      })
      await loadGnssTimelineSource(mode, mixed.read, 'nmea', false, mixed)
      if (generation !== workspaceDataGeneration || mixedFile.value !== input) return false
      mixedReady.value = true
      recentInputFilesStore.record({ path, name, sizeBytes: source.size })
      return true
    } catch (error) {
      if (generation !== workspaceDataGeneration) return false
      clearMixedGnss()
      fileTimeline.clearTimeline()
      clearGnssData()
      clearFlowConsole()
      report(error)
      return false
    } finally {
      if (generation === workspaceDataGeneration) fileInputLoading.value = false
    }
  }

  const loadRtcmSppSelection = async (
    path: string,
    inputs: Array<File | string>,
    timelineMode: FileTimelineMode,
  ): Promise<void> => {
    if (fileInputLoading.value) return
    const generation = workspaceDataGeneration
    fileInputLoading.value = true
    const captureTimeS = filePath.value === path ? Date.parse(rtcmSppCaptureTime.value) / 1000 : NaN
    const [primary = path, ...companions] = inputs
    const nameOf = (item: File | string) =>
      typeof item === 'string' ? rtcmBasename(item) : item.name
    const name = nameOf(primary)
    const tag = companions.find(
      (item) => nameOf(item).toLowerCase() === `${name.toLowerCase()}.tag`,
    )
    const navigation = companions.filter((item) => isRnxFileName(nameOf(item)))
    try {
      if (globalDevice.value.type === 'serial' || globalDevice.value.type === 'network')
        await closeCurrDevice()
      if (generation !== workspaceDataGeneration) return
      const ending = sppStream
      sppStream = undefined
      ending?.close()
      await filePlaybackService.stop()
      if (generation !== workspaceDataGeneration) return
      dataSourceSettings.activeSource = 'file'
      globalDevice.value = { type: 'file', path, connected: false }
      filePath.value = path
      saveDataSourceSettings()
      let fixes = 0
      let sizeBytes = 0
      const rawMessages = isWindowActive('raw-messages') ? new RtcmMessageStream() : undefined
      await loadGnssTimelineSource(
        timelineMode,
        async (onChunk, onProgress) => {
          try {
            const result = await solveRtcmSppFile(
              {
                data:
                  typeof primary !== 'string' &&
                  typeof window.electronAPI?.gnssSppFileInfo === 'function'
                    ? window.electronAPI.getPathForFile(primary) || primary
                    : primary,
                tag,
                navigation,
                captureTimeS: Number.isFinite(captureTimeS) ? captureTimeS : undefined,
              },
              onChunk,
              onProgress,
              rawMessages
                ? (bytes) => {
                    if (generation === workspaceDataGeneration)
                      addRtcmMessages(rawMessages.push(bytes))
                  }
                : undefined,
            )
            if (!result.epochs) throw new Error(t('data.sppNoObservations'))
            fixes = result.fixes
            sizeBytes = result.sizeBytes
          } finally {
            if (rawMessages && generation === workspaceDataGeneration)
              addRtcmMessages(rawMessages.finish())
          }
        },
        'nmea',
        false,
      )
      if (generation !== workspaceDataGeneration) return
      if (fixes) ElMessage.success(t('data.sppFileSolved', { count: fixes }))
      else ElMessage.warning(t('data.sppFileNoFix'))
      recentInputFilesStore.record({
        path,
        name,
        paths:
          inputs.length > 1 && inputs.every((item) => typeof item === 'string')
            ? (inputs as string[])
            : undefined,
        sizeBytes,
      })
    } catch (error) {
      if (generation !== workspaceDataGeneration) return
      fileTimeline.clearTimeline()
      ElMessage.error(
        t('data.dataLoadFailed', {
          error: error instanceof Error ? error.message : String(error),
        }),
      )
    } finally {
      if (generation === workspaceDataGeneration) fileInputLoading.value = false
    }
  }

  const handleDrop = async (event: DragEvent) => {
    if (!isFileDrag(event)) return
    event.preventDefault()
    event.stopPropagation()
    isDragOver.value = false
    const generation = workspaceDataGeneration

    if (event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files.length > 0) {
      const files = Array.from(event.dataTransfer.files)
      const mode = dataSourceSettings.file.format
      const inspected = await Promise.all(
        files.map(async (file) => {
          const bytes = new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer())
          const detected = inspectFormat(bytes, file.name, mode)
          return {
            file,
            bytes,
            detected,
            format:
              mode === 'auto'
                ? detected?.candidate || detected?.disabled
                  ? 'raw'
                  : (detected?.format ?? 'raw')
                : mode,
          }
        }),
      )
      if (generation !== workspaceDataGeneration) return
      if (globalDevice.value.type === 'serial' || globalDevice.value.type === 'network') {
        try {
          await closeCurrDevice()
        } catch (error) {
          if (generation === workspaceDataGeneration)
            ElMessage.error(error instanceof Error ? error.message : String(error))
          return
        }
        if (generation !== workspaceDataGeneration) return
      }
      if (files.length === 1 && inspected[0].format === 'nmea-rtcm3') {
        const primary = files[0]
        const path = window.electronAPI?.getPathForFile?.(primary) || primary.name
        selectedFiles.value = [primary]
        selectedPaths.value = []
        selectedFilePath.value = path
        detectedFormats.file = inspected[0].detected
        formatAttempted.file = true
        await loadMixedSelection(path, primary, 'loaded')
        return
      }
      clearMixedGnss()
      const sppIndex = sppSelectionIndex(
        files.map((file) => file.name),
        inspected.map((item) => item.format),
      )
      if (sppIndex >= 0) {
        const primary = files[sppIndex]
        const path = window.electronAPI?.getPathForFile(primary) || primary.name
        const inputs = [primary, ...files.filter((_, index) => index !== sppIndex)]
        selectedFiles.value = inputs
        selectedPaths.value = []
        selectedFilePath.value = path
        detectedFormats.file = inspected[sppIndex].detected
        formatAttempted.file = true
        await loadRtcmSppSelection(path, inputs, 'loaded')
        return
      }
      // LiDAR MCAP 录像优先分发（避免被文本分支误吞）；一次拖入多个分片时合并为单会话加载
      const mcapFiles = inspected.filter((item) => item.format === 'mcap').map((item) => item.file)
      // GNSS-Raw 文件（RTCM 单文件 / RINEX obs+nav 组合）按名字识别，合并一次加载
      const gnssRawFiles = inspected
        .filter((item) => item.format === 'rtcm3' || item.format === 'rinex')
        .map((item) => item.file)
      if (
        new Set(
          inspected
            .filter((item) => item.format === 'rtcm3' || item.format === 'rinex')
            .map((item) => item.format),
        ).size > 1
      ) {
        ElMessage.warning(t('app.toolbar.fileSelectionMixed'))
        return
      }

      for (const item of inspected) {
        if (generation !== workspaceDataGeneration) return
        const { file, bytes, detected, format } = item
        try {
          detectedFormats.file = detected
          formatAttempted.file = true
          if (
            mode !== 'auto' &&
            detected &&
            detected.format !== mode &&
            mode !== 'raw' &&
            mode !== 'regex'
          ) {
            ElMessage.warning(
              t('data.formatMismatch', {
                selected: FORMAT_LABELS[mode],
                detected: FORMAT_LABELS[detected.format],
              }),
            )
          }
          // 根据文件类型进行不同处理
          if (format === 'mcap') {
            // 分片随首个 .mcap 一起批量加载，其余分片跳过
            if (file !== mcapFiles[0]) continue
            const ok = await mcapPlayer.loadFromFiles(mcapFiles)
            if (generation !== workspaceDataGeneration) return
            if (ok) continue
            if (mcapPlayer.status.value === 'error') {
              throw new Error(mcapPlayer.errorText.value)
            }
            continue
          }
          if (format === 'rtcm3' || format === 'rinex') {
            // 原始观测格式优先；切换应用后残留的 NMEA/POS 设置不能把它们当作定位文本。
            // 同批 GNSS-Raw 文件随首个一起加载（RTCM 单文件 / RINEX obs+nav）
            if (file !== gnssRawFiles[0]) continue
            const droppedPath = window.electronAPI?.getPathForFile(file) || file.name
            selectedFiles.value = gnssRawFiles
            selectedFilePath.value = droppedPath
            filePath.value = droppedPath
            dataSourceSettings.activeSource = 'file'
            saveDataSourceSettings()
            const ok = await gnssRaw.loadFromFiles(
              gnssRawFiles,
              format === 'rtcm3' ? 'rtcm' : 'rnx',
            )
            if (generation !== workspaceDataGeneration) return
            if (ok) continue
            throw new Error(gnssRaw.errorText.value)
          }
          if (
            format !== 'raw' ||
            !bytes.some((byte) => byte === 0 || byte < 9 || (byte > 13 && byte < 32))
          ) {
            // 处理文本文件
            const droppedPath = window.electronAPI?.getPathForFile(file) || file.name
            selectedFiles.value = [file]
            selectedFilePath.value = droppedPath
            filePath.value = droppedPath
            recentInputFilesStore.record({
              path: droppedPath,
              name: file.name,
              sizeBytes: file.size,
            })
            globalDevice.value = {
              type: 'file',
              path: droppedPath,
              connected: false,
            }
            dataSourceSettings.activeSource = 'file'
            saveDataSourceSettings()

            if (isGnssSolutionParser(activeDataParser.value)) {
              await filePlaybackService.stop()
              if (generation !== workspaceDataGeneration) return
              await loadGnssTimelineFile(file, 'loaded')
              break
            }

            await handleTextFile(file)
          } else {
            initFlowConsole(
              Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0').toUpperCase()).join(
                ' ',
              ),
            )
            ElMessage.warning(
              detected?.disabled
                ? t('data.formatDisabled', { format: FORMAT_LABELS[detected.format] })
                : t('data.formatBinaryPreview'),
            )
          }
        } catch (error) {
          if (generation !== workspaceDataGeneration) return
          if (
            activeDataModes.value.includes('gnss') ||
            isGnssSolutionParser(activeDataParser.value)
          ) {
            fileTimeline.clearTimeline()
            clearGnssData()
          }
          ElMessage({
            message: t('data.fileProcessFailed', { name: file.name, error }),
            type: 'error',
            placement: 'bottom-right',
            offset: 50,
          })
        }
      }
    }
  }

  // 处理文本文件
  const handleTextFile = (file: File): Promise<void> => {
    const generation = workspaceDataGeneration
    return new Promise((resolve, reject) => {
      const reader = new FileReader()

      reader.onload = (e) => {
        if (generation !== workspaceDataGeneration) return resolve()
        try {
          const content = e.target?.result as string

          if (!loadTextIntoActiveWindows(content)) {
            emitter.emit('file-imported', { type: 'text', data: content, filename: file.name })
          }
          resolve()
        } catch (error) {
          ElMessage({
            message: t('data.textFileReadFailed', { name: file.name, error }),
            type: 'error',
            placement: 'bottom-right',
            offset: 50,
          })
          reject(error)
        }
      }

      reader.onerror = () => reject(new Error(t('data.fileReadFailed')))
      reader.readAsText(file)
    })
  }

  /**
   * 打开输入对话框
   */
  const inputDialog = (request?: unknown) => {
    if (!showInputDialog.value) beginDataSourceEdit()
    const requestedTab =
      typeof request === 'string'
        ? request
        : request && typeof request === 'object' && 'tab' in request
          ? (request as { tab?: unknown }).tab
          : undefined
    const requestedProtocol =
      request && typeof request === 'object' && 'protocol' in request
        ? (request as { protocol?: unknown }).protocol
        : undefined
    if (requestedTab === 'serial' || requestedTab === 'file' || requestedTab === 'network') {
      activeTab.value = requestedTab
    } else {
      // 未指定 tab 时回到上次确认的数据源：未确认（取消/关闭）的 tab 切换不留存
      activeTab.value = dataSourceSettings.activeSource
    }
    if (requestedTab === 'network' && requestedProtocol === 'tcp') networkProtocol.value = 'tcp'
    showInputDialog.value = true
    searchSerialPorts(true)
  }

  /**
   * 自动检索当前存在的串口设备
   */
  const searchSerialPorts = async (silent: boolean | Event = false): Promise<void> => {
    try {
      serialPorts.value = await serialService.listPorts()
    } catch (error) {
      console.error('自动检索串口设备失败:', error)
      if (silent !== true) {
        ElMessage({
          message: t('data.serialAutodetectFailed'),
          type: 'error',
          placement: 'bottom-right',
          offset: 50,
        })
      }
    }
  }

  /**
   * 处理串口配置提交
   * @returns 串口命令字符串
   */
  const handleSerialSubmit = async (generation: number): Promise<string> => {
    const friendlyName = serialPort.value
    const baudRate = serialBaudRate.value
    const dataBits = serialDataBits.value
    const stopBits = serialStopBits.value
    const parity = serialParity.value
    const rts = serialRts.value
    const dtr = serialDtr.value

    if (!friendlyName || !baudRate || !dataBits || !stopBits || !parity) return ''

    const port =
      serialPorts.value.find((entry) => entry.path === friendlyName)?.path ??
      extractSerialPortPath(friendlyName)
    if (!port) return ''
    if (globalDevice.value.type === 'serial' && globalDevice.value.connected === true) {
      const device = globalDevice.value
      if (
        device.path === port &&
        device.baudRate === Number(baudRate) &&
        device.dataBits === Number(dataBits) &&
        device.stopBits === Number(stopBits) &&
        device.parity === parity &&
        device.rts === rts &&
        device.dtr === dtr
      )
        return port
    }
    await closeCurrDevice()
    if (generation !== workspaceDataGeneration) return ''

    // 设置全局设备信息
    fileTimeline.clearTimeline()
    globalDevice.value = {
      type: 'serial',
      path: port,
      baudRate: Number(baudRate),
      dataBits: Number(dataBits),
      stopBits: Number(stopBits),
      parity: parity,
      rts,
      dtr,
      connected: false,
    }

    saveDataSourceSettings()

    // 调用 openCurrDevice 函数打开设备
    openCurrDevice()

    return port
  }

  /**
   * 处理网络配置提交
   * @returns 网络命令字符串
   */
  const handleNetworkSubmit = async (generation: number): Promise<string> => {
    const options: NetworkConnectionOptions = {
      protocol: networkProtocol.value,
      host: networkIp.value.trim(),
      port: Number(networkPort.value),
    }
    const validationError = validateNetworkOptions(options)
    if (validationError) {
      ElMessage({
        message: validationError,
        type: 'warning',
        placement: 'bottom-right',
        offset: 50,
      })
      return ''
    }

    await closeCurrDevice()
    if (generation !== workspaceDataGeneration) return ''
    fileTimeline.clearTimeline()
    globalDevice.value = {
      type: 'network',
      path: `${options.protocol}://${options.host}:${options.port}`,
      protocol: options.protocol,
      host: options.host,
      port: options.port,
      connected: false,
    }
    saveDataSourceSettings()
    openCurrDevice()
    return globalDevice.value.path ?? ''
  }

  // 路径/最近文件选择清除浏览器 File 引用，避免读到上一次选择的文件。
  const selectFilePath = (path: string) => {
    selectedFiles.value = []
    selectedPaths.value = []
    selectedFilePath.value = ''
    filePath.value = path
    detectedFormats.file = undefined
    formatAttempted.file = false
    if (path) void detectSelectedFile(undefined, path)
  }

  // 文件输入统一选择文本文件或同一会话的 MCAP 分片，确认时按扩展名分发。
  // 使用带 scope 记忆的原生对话框: 数据接入的上次目录独立于其它模块记忆。
  const selectTargetFile = async () => {
    const generation = workspaceDataGeneration
    const solutionParserSelected =
      dataSourceSettings.file.format !== 'auto' &&
      isGnssSolutionParser(dataSourceSettings.file.parser)
    const acceptGnssText = activeDataModes.value.includes('gnss') || solutionParserSelected
    // Web 构建没有原生对话框：退回隐藏的 input[type=file]，选择语义保持一致。
    if (!window.electronAPI?.openFileDialog) {
      const fileInput = document.createElement('input')
      fileInput.type = 'file'
      fileInput.accept = acceptGnssText
        ? ''
        : '.txt,.csv,.dat,.log,.nmea,.nmea&rtcm,.nmea&rtcm3,.pos,.mcap,.rtcm3,.rtcm,.rtc,.rt3,.rnx,.obs,.nav,.glo'
      fileInput.multiple = !solutionParserSelected || useRtcmSppHere()
      fileInput.style.display = 'none'
      document.body.appendChild(fileInput)
      fileInput.onchange = async () => {
        const files = Array.from(fileInput.files ?? [])
        fileInput.remove()
        if (files.length === 0) return
        const kinds = await detectSelectionKinds(files, [])
        const allMcap = kinds.every((kind) => kind === 'mcap')
        const allRnx = kinds.every((kind) => kind === 'rinex')
        const sppIndex = sppSelectionIndex(
          files.map((file) => file.name),
          kinds,
        )
        if (files.length > 1 && !allMcap && !allRnx && sppIndex < 0) {
          ElMessage.warning(t('app.toolbar.fileSelectionMixed'))
          return
        }
        const file = files[Math.max(0, sppIndex)]
        filePath.value = window.electronAPI?.getPathForFile(file) || file.name
        selectedFilePath.value = filePath.value
        selectedFiles.value = [file, ...files.filter((item) => item !== file)]
        selectedPaths.value = []
        void detectSelectedFile(file, filePath.value)
      }
      fileInput.oncancel = () => fileInput.remove()
      fileInput.click()
      return
    }
    selectedFiles.value = []
    selectedPaths.value = []
    const paths = (await window.electronAPI.openFileDialog({
      scope: 'data-access-file',
      filters: acceptGnssText
        ? [
            { name: 'NMEA / RTKLIB POS / RTCM3', extensions: ['*'] },
            { name: 'All Files', extensions: ['*'] },
          ]
        : [
            {
              name: 'Log / MCAP / RTCM / RINEX',
              extensions: [
                'txt',
                'csv',
                'dat',
                'log',
                'nmea',
                'nmea&rtcm',
                'nmea&rtcm3',
                'pos',
                'mcap',
                'rtcm3',
                'rtcm',
                'rtc',
                'rt3',
                'rnx',
                'obs',
                'nav',
                'gnav',
                'hnav',
                'qnav',
                'lnav',
                'cnav',
                'glo',
                'gps',
                'gal',
              ],
            },
            { name: 'All Files', extensions: ['*'] },
          ],
      multi: !solutionParserSelected || useRtcmSppHere(),
    })) as string[] | null
    if (generation !== workspaceDataGeneration || !paths || paths.length === 0) return
    const kinds = await detectSelectionKinds([], paths)
    if (generation !== workspaceDataGeneration) return
    const allMcap = kinds.every((kind) => kind === 'mcap')
    const allRnx = kinds.every((kind) => kind === 'rinex')
    const sppIndex = sppSelectionIndex(paths, kinds)
    if (paths.length > 1 && !allMcap && !allRnx && sppIndex < 0) {
      ElMessage.warning(t('app.toolbar.fileSelectionMixed'))
      return
    }
    const primary = paths[Math.max(0, sppIndex)]
    filePath.value = primary
    selectedFilePath.value = primary
    selectedPaths.value = [primary, ...paths.filter((path) => path !== primary)]
    void detectSelectedFile(undefined, primary)
  }

  // 添加一个响应式变量来存储选择的文件对象
  // 重构handleFileSubmit函数，负责读取文件内容并初始化数据
  const handleFileSubmit = (): string => {
    const generation = workspaceDataGeneration
    const fileCmd = filePath.value.trim()

    if (!fileCmd) {
      ElMessage({
        message: t('data.selectFileFirst'),
        type: 'error',
        placement: 'bottom-right',
        offset: 50,
      })
      return ''
    }

    recentInputFilesStore.record({
      path: fileCmd,
      name: mcapBasename(fileCmd),
      sizeBytes: selectedFilePath.value === fileCmd ? (selectedFile.value?.size ?? 0) : 0,
    })

    // 设置全局设备信息
    globalDevice.value = {
      type: 'file',
      path: fileCmd,
      connected: false,
    }
    saveDataSourceSettings()

    if (fileTimeTag.value) {
      prepareFileReplay(fileCmd)
      return fileCmd
    }

    void filePlaybackService.stop()

    if (isGnssSolutionParser(activeDataParser.value)) {
      const loadTimeline =
        selectedFile.value && selectedFilePath.value === fileCmd
          ? loadGnssTimelineFile(selectedFile.value, 'loaded')
          : window.ipcRenderer
            ? loadGnssTimelinePath(fileCmd, 'loaded')
            : null

      if (!loadTimeline) {
        ElMessage({
          message: t('data.reselectFile'),
          type: 'warning',
          placement: 'bottom-right',
          offset: 50,
        })
        return fileCmd
      }

      void loadTimeline.catch((error) => {
        if (generation !== workspaceDataGeneration) return
        fileTimeline.clearTimeline()
        clearGnssData()
        ElMessage({
          message: t('data.dataLoadFailed', {
            error: error instanceof Error ? error.message : String(error),
          }),
          type: 'error',
          placement: 'bottom-right',
          offset: 50,
        })
      })
      return fileCmd
    }

    // 如果有文件对象引用，直接使用它读取内容
    if (selectedFile.value && selectedFilePath.value === fileCmd) {
      fileTimeline.clearTimeline()
      const reader = new FileReader()
      reader.onload = (e) => {
        if (generation !== workspaceDataGeneration) return
        const content = e.target?.result as string
        try {
          loadTextIntoActiveWindows(content)
        } catch (error) {
          ElMessage({
            message: t('data.dataLoadFailed', { error }),
            type: 'error',
            placement: 'bottom-right',
            offset: 50,
          })
        }
      }

      reader.onerror = () => {
        if (generation !== workspaceDataGeneration) return
        ElMessage({
          message: t('data.fileReadError'),
          type: 'error',
          placement: 'bottom-right',
          offset: 50,
        })
      }

      reader.readAsText(selectedFile.value)
    } else if (window.ipcRenderer) {
      // 原生文件对话框只返回路径（没有浏览器 File 对象）：
      // Electron 下按路径经主进程读全文，与拖放（带 File 对象）行为对齐。
      fileTimeline.clearTimeline()
      const chunks: string[] = []
      void textFileStreamService
        .read(fileCmd, {
          onChunk: (chunk) => chunks.push(chunk),
          onProgress: () => undefined,
        })
        .then(() => {
          if (generation !== workspaceDataGeneration) return
          try {
            loadTextIntoActiveWindows(chunks.join(''))
          } catch (error) {
            ElMessage({
              message: t('data.dataLoadFailed', { error }),
              type: 'error',
              placement: 'bottom-right',
              offset: 50,
            })
          }
        })
        .catch((error) => {
          if (generation !== workspaceDataGeneration) return
          ElMessage({
            message: t('data.dataLoadFailed', {
              error: error instanceof Error ? error.message : String(error),
            }),
            type: 'error',
            placement: 'bottom-right',
            offset: 50,
          })
        })
    } else {
      // 浏览器端没有文件对象时无法按路径读取，显示提示信息
      ElMessage({
        message: t('data.reselectFile'),
        type: 'warning',
        placement: 'bottom-right',
        offset: 50,
      })
    }

    return fileCmd
  }

  const openCurrDevice = () => {
    if (!pendingDeviceClose && globalDevice.value.connected === false) {
      if (globalDevice.value.connecting === true) return
      if (globalDevice.value.type === 'serial') {
        const device = globalDevice.value
        const options = currentSerialOptions()
        if (!options) return
        const attempt = ++serialOpenAttempt
        globalDevice.value.connecting = true
        const opening = serialService.open(options, flowDisplayFormat.value)
        pendingSerialOpen = opening
        void opening
          .then((connectionId) => {
            if (attempt !== serialOpenAttempt || globalDevice.value !== device) return
            beginStreamDetection('serial')
            beginLiveGnssHistory()
            globalDevice.value.connecting = false
            globalDevice.value.connected = true
            activeDataTransport.activate('serial', connectionId)
            if (serialService.inbox.activate(connectionId))
              ElMessage.warning(t('data.openBufferOverflow'))
          })
          .catch((error) => {
            if (attempt !== serialOpenAttempt || globalDevice.value !== device) return
            globalDevice.value.connecting = false
            ElMessage({
              message: `${error.message}`,
              type: 'error',
              placement: 'bottom-right',
              offset: 50,
            })
          })
          .finally(() => {
            if (pendingSerialOpen === opening) pendingSerialOpen = undefined
          })
      } else if (globalDevice.value.type === 'network') {
        openNetworkDevice()
      }
    }
  }

  const removeCurrDevice = ({ clearWorkspace = false } = {}): void => {
    // Capture the old device for native teardown, but stop routing and clear
    // the workspace now, before any of the incoming application's panels mount.
    const device = globalDevice.value
    const closing = closeCurrDevice()
    if (!clearWorkspace) {
      if (device.type === 'file') fileTimeline.clearTimeline()
      void closing
        .then(() => {
          if (globalDevice.value === device) globalDevice.value = { connected: null }
        })
        .catch((error) => ElMessage.error(error instanceof Error ? error.message : String(error)))
      return
    }

    ++workspaceDataGeneration
    clearMixedGnss()
    globalDevice.value = { connected: null }
    activeDataTransport.clear()
    resetStreamDetection()
    gnssLiveHistory.discard()
    fileTimeline.clearTimeline()
    clearGnssBuffer()
    clearGnssData()
    clearFlowData()
    clearFlowConsole()
    gnssRaw.reset()
    mcapPlayer.reset()
    fileInputLoading.value = false
    selectedFiles.value = []
    selectedPaths.value = []
    selectedFilePath.value = ''
    fileProbeBytes = new Uint8Array()
    for (const source of ['serial', 'network', 'file'] as const) {
      formatAttempted[source] = false
      detectedFormats[source] = undefined
    }
    if (logRecordingActive.value) void toggleLogRecording()
    void closing.catch((error) =>
      ElMessage.error(error instanceof Error ? error.message : String(error)),
    )
  }

  const closeCurrDevice = (): Promise<void> => {
    if (pendingDeviceClose) return pendingDeviceClose
    const device = globalDevice.value
    let closing: Promise<void>
    if (device.type === 'serial') {
      const options = currentSerialOptions()
      if (!options) return Promise.resolve()
      ++serialOpenAttempt
      // The port can still be opening when a switch is requested. A close
      // issued before that completes may do nothing and leave the handle open.
      closing = pendingSerialOpen
        ? pendingSerialOpen.catch(() => undefined).then(() => serialService.close(options))
        : serialService.close(options)
    } else if (device.type === 'network') {
      cancelNetworkReconnect()
      networkOpenAttempt++
      closing = device.connecting
        ? networkService.cancelPending().then(() => networkService.close())
        : networkService.close()
    } else if (device.type === 'file') {
      device.connected = false
      fileTimeline.pause()
      closing = filePlaybackService.stop()
    } else return Promise.resolve()

    device.connecting = false
    pendingDeviceClose = closing
      .then(() => {
        if (globalDevice.value !== device) return
        if (device.type === 'serial' || device.type === 'network') {
          finishStreamDetection()
          device.connected = false
          activeDataTransport.clear(device.type)
          stopLiveGnssHistory()
        }
      })
      .finally(() => {
        pendingDeviceClose = undefined
      })
    return pendingDeviceClose
  }

  /**
   * 单文件交接共用连接保护、设置提交和失败回滚；多文件 RINEX 不进入此通道。
   * 文本投影使用目标应用的面板定义，而不是导航前的当前应用。
   */
  const loadSingleFileHandoff = async (
    file: AppHandoffFile,
    loader: 'gnss' | 'text',
    targetAppId?: string,
  ): Promise<boolean> => {
    const generation = workspaceDataGeneration
    if (!window.ipcRenderer || !file.path) throw new Error(t('app.handoff.loadUnavailable'))
    const format = file.format
    if (format !== 'nmea-rtcm3' && !isTextFormat(format)) throw new Error('INVALID_HANDOFF_FORMAT')
    if (logRecordingActive.value) {
      ElMessage.warning(t('app.handoff.recordingActive'))
      return false
    }

    const previousSettings = snapshotDataSourceSettings()
    const previousDevice = { ...globalDevice.value }
    const previousSelectedFiles = selectedFiles.value
    const previousSelectedPaths = selectedPaths.value
    const previousSelectedFilePath = selectedFilePath.value
    const previousDetectedFormat = detectedFormats.file
    const previousFormatAttempted = formatAttempted.file
    const liveSourceNeedsReplacement =
      (globalDevice.value.type === 'serial' || globalDevice.value.type === 'network') &&
      (globalDevice.value.connected === true ||
        globalDevice.value.connecting === true ||
        (globalDevice.value.type === 'network' && networkLoop.value))

    if (liveSourceNeedsReplacement) {
      try {
        await ElMessageBox.confirm(
          t('app.handoff.replaceActiveMessage'),
          t('app.handoff.replaceActiveTitle'),
          {
            confirmButtonText: t('app.handoff.replaceActiveConfirm'),
            cancelButtonText: t('app.cancel'),
            type: 'warning',
          },
        )
      } catch {
        return false
      }
    }

    const restorePreviousSource = async (): Promise<void> => {
      await filePlaybackService.stop().catch(() => undefined)
      if (generation !== workspaceDataGeneration) return
      fileTimeline.clearTimeline()
      clearGnssData()
      clearFlowData()
      clearFlowConsole()
      dataSourceSettings.activeSource = previousSettings.activeSource
      Object.assign(dataSourceSettings.serial, previousSettings.serial)
      Object.assign(dataSourceSettings.file, previousSettings.file)
      Object.assign(dataSourceSettings.network, previousSettings.network)
      detectedFormats.file = previousDetectedFormat
      formatAttempted.file = previousFormatAttempted
      selectedFiles.value = previousSelectedFiles
      selectedPaths.value = previousSelectedPaths
      selectedFilePath.value = previousSelectedFilePath
      globalDevice.value = {
        ...previousDevice,
        ...(previousDevice.type === 'file'
          ? {}
          : { connected: previousDevice.connected === null ? null : false, connecting: false }),
      }
      saveDataSourceSettings()
      if (previousDevice.type === 'file' && previousDevice.path) {
        const reader: GnssTimelineReader = (onChunk, onProgress) =>
          textFileStreamService.read(previousDevice.path!, { onChunk, onProgress })
        if (effectiveFormat('file') === 'nmea-rtcm3') {
          await loadMixedSelection(
            previousDevice.path,
            previousSelectedFiles[0] ?? previousDevice.path,
            'loaded',
          )
        } else if (isGnssSolutionParser(activeDataParser.value)) {
          await loadGnssTimelinePath(previousDevice.path, 'loaded')
        } else if (isTextFormat(previousSettings.file.format)) {
          await loadTextTimelineSource(reader)
        }
      }
    }

    if (generation !== workspaceDataGeneration) return false
    await closeCurrDevice()
    if (generation !== workspaceDataGeneration) return false
    selectedFiles.value = []
    selectedPaths.value = []
    selectedFilePath.value = ''
    filePath.value = file.path
    fileTimeTag.value = false
    fileStartOffset.value = 0
    dataSourceSettings.activeSource = 'file'
    dataSourceSettings.file.format = format
    dataSourceSettings.file.parser = format === 'nmea-rtcm3' ? 'nmea' : format
    if (format === 'regex' && file.regexPattern) {
      dataSourceSettings.file.regexPattern = file.regexPattern
    }
    detectedFormats.file = undefined
    formatAttempted.file = false
    globalDevice.value = { type: 'file', path: file.path, connected: false }
    saveDataSourceSettings()

    try {
      clearMixedGnss()
      if (format === 'nmea-rtcm3') {
        if (!(await loadMixedSelection(file.path, file.path, 'loaded', targetAppId)))
          throw new Error('HANDOFF_LOAD_FAILED')
      } else if (loader === 'gnss') {
        await loadGnssTimelinePath(file.path, 'loaded')
      } else {
        const target = applications.value.find((application) => application.id === targetAppId)
        if (!target) throw new Error('HANDOFF_TARGET_UNAVAILABLE')
        const windows = getWindowsByIds(target.windowIds)
        const projectFlow = windows.some(
          (definition) =>
            definition.id === 'plot' ||
            definition.funcMode === 'flow' ||
            definition.funcMode === 'motor',
        )
        await loadTextTimelineSource(
          (onChunk, onProgress) => textFileStreamService.read(file.path, { onChunk, onProgress }),
          { projectFlow, mode: 'loaded', readCheckpoints: checkpointReader(file.path) },
        )
      }
      if (generation !== workspaceDataGeneration) return false
      recentInputFilesStore.record({
        path: file.path,
        name: mcapBasename(file.path),
        sizeBytes: file.sizeBytes,
      })
      return true
    } catch (error) {
      if (generation !== workspaceDataGeneration) return false
      await restorePreviousSource().catch((restoreError) => {
        console.error('Failed to restore the data source after handoff failure:', restoreError)
      })
      throw error
    }
  }

  const loadGnssSolutionHandoff = async (file: AppHandoffFile): Promise<boolean> => {
    if (file.format !== 'nmea' && file.format !== 'rtklib-pos') {
      throw new Error('INVALID_HANDOFF_FORMAT')
    }
    return loadSingleFileHandoff(file, 'gnss')
  }

  const loadTextFileHandoff = async (file: AppHandoffFile, targetAppId: string): Promise<boolean> =>
    loadSingleFileHandoff(file, 'text', targetAppId)

  /**
   * 提交输入表单
   */
  const submitInput = async (generation: number) => {
    const source = activeTab.value
    if (source === 'file' && filePath.value.trim()) {
      const path = filePath.value.trim()
      const file = selectedFilePath.value === path ? (selectedFile.value ?? undefined) : undefined
      const detected = await detectSelectedFile(file, path)
      if (generation !== workspaceDataGeneration) return
      const chosen = dataSourceSettings.file.format
      if (effectiveFormat('file') !== 'nmea-rtcm3') clearMixedGnss()
      if (
        chosen !== 'auto' &&
        chosen !== 'raw' &&
        chosen !== 'regex' &&
        detected &&
        detected.format !== chosen
      )
        ElMessage.warning(
          t('data.formatMismatch', {
            selected: FORMAT_LABELS[chosen],
            detected: FORMAT_LABELS[detected.format],
          }),
        )
      if (globalDevice.value.type === 'serial' || globalDevice.value.type === 'network')
        await closeCurrDevice()
      if (generation !== workspaceDataGeneration) return
    }
    // MCAP 自带结构与时间索引，不经过文本解析器、时间标签回放或设备连接。
    if (source === 'file' && fileIsMcap.value) {
      const path = filePath.value.trim()
      const files = selectedFilePath.value === path ? selectedFiles.value : []
      const pathList = selectedFilePath.value === path ? selectedPaths.value : []
      const recent = recentInputFilesStore.list().find((item) => item.path === path)
      fileInputLoading.value = true
      try {
        const ok =
          files.length > 0
            ? await mcapPlayer.loadFromFiles(files)
            : pathList.length > 1
              ? await mcapPlayer.loadFromPaths(pathList)
              : recent?.paths?.length
                ? await mcapPlayer.loadFromPaths(recent.paths)
                : await mcapPlayer.loadFromPath(path)
        if (generation !== workspaceDataGeneration) return
        if (!ok) {
          if (mcapPlayer.status.value === 'error') throw new Error(mcapPlayer.errorText.value)
          return
        }
        dataSourceChangesCommitted = true
        dataSourceSettings.activeSource = 'file'
        filePath.value = path
        saveDataSourceSettings()
        showInputDialog.value = false
      } catch (error) {
        if (generation !== workspaceDataGeneration) return
        ElMessage.error(
          `${t('lidar.playback.loadFailed')}: ${error instanceof Error ? error.message : String(error)}`,
        )
      } finally {
        if (generation === workspaceDataGeneration) fileInputLoading.value = false
      }
      return
    }
    // RTCM 二进制流 / RINEX 文本自带解码管线（Worker + WASM），不经过文本解析器、时间标签回放或设备连接。
    if (source === 'file') {
      const path = filePath.value.trim()
      const files = selectedFilePath.value === path ? selectedFiles.value : []
      const pathList = selectedFilePath.value === path ? selectedPaths.value : []
      const format = effectiveFormat('file')
      if (format === 'nmea-rtcm3' && path) {
        dataSourceChangesCommitted = true
        showInputDialog.value = false
        await loadMixedSelection(path, files[0] ?? path, fileTimeTag.value ? 'replay' : 'loaded')
        return
      }
      if (format === 'rtcm3' && useRtcmSppHere() && path) {
        const recent = recentInputFilesStore.list().find((item) => item.path === path)
        const inputs = files.length ? files : pathList.length ? pathList : (recent?.paths ?? [path])
        dataSourceChangesCommitted = true
        showInputDialog.value = false
        await loadRtcmSppSelection(path, inputs, fileTimeTag.value ? 'replay' : 'loaded')
        return
      }
      const isGnssRaw = format === 'rtcm3' || format === 'rinex'
      if (isGnssRaw) {
        // 立即关闭弹框、后台解码：加载进度由各 GNSS-Raw 面板的进度条展示，
        // 失败时弹错误提示（面板内同时显示错误状态）。
        dataSourceChangesCommitted = true
        dataSourceSettings.activeSource = 'file'
        saveDataSourceSettings()
        showInputDialog.value = false
        void (async () => {
          try {
            const ok =
              files.length > 0
                ? await gnssRaw.loadFromFiles(files, format === 'rtcm3' ? 'rtcm' : 'rnx')
                : await gnssRaw.loadFromPaths(
                    pathList.length > 1 ? pathList : [path],
                    format === 'rtcm3' ? 'rtcm' : 'rnx',
                  )
            if (!ok && generation === workspaceDataGeneration)
              throw new Error(gnssRaw.errorText.value)
          } catch (error) {
            if (generation !== workspaceDataGeneration) return
            ElMessage.error(
              `${t('gnssRaw.common.loadError')}: ${error instanceof Error ? error.message : String(error)}`,
            )
          }
        })()
        return
      }
    }
    if (
      source === 'file' &&
      effectiveFormat('file') === 'raw' &&
      fileProbeBytes.some((byte) => byte === 0 || byte < 9 || (byte > 13 && byte < 32))
    ) {
      initFlowConsole(
        Array.from(fileProbeBytes, (byte) => byte.toString(16).padStart(2, '0').toUpperCase()).join(
          ' ',
        ),
      )
      ElMessage.warning(t('data.formatBinaryPreview'))
      dataSourceChangesCommitted = true
      dataSourceSettings.activeSource = 'file'
      saveDataSourceSettings()
      showInputDialog.value = false
      return
    }
    if (sourceFormat.value === 'regex') {
      try {
        createRecordRegex(sourceRegexPattern.value)
      } catch (error) {
        ElMessage({
          message: t('data.regexPatternInvalid', {
            message: error instanceof Error ? error.message : String(error),
          }),
          type: 'error',
          placement: 'bottom-right',
          offset: 50,
        })
        return
      }
    }

    let command = ''

    switch (source) {
      case 'serial':
        command = await handleSerialSubmit(generation)
        break
      case 'network':
        command = await handleNetworkSubmit(generation)
        break
      case 'file':
        command = handleFileSubmit()
        break
    }

    if (generation !== workspaceDataGeneration) return
    if (command) {
      dataSourceChangesCommitted = true
      dataSourceSettings.activeSource = source
      saveDataSourceSettings()
      if (source !== 'file') {
        console.log('输入的指令:', command)
      }
      showInputDialog.value = false
    } else {
      ElMessage({
        message: t('data.enterCommand'),
        type: 'warning',
        placement: 'bottom-right',
        offset: 50,
      })
    }
  }

  let submittingInput = false
  const handleInputSubmit = async () => {
    if (submittingInput || fileInputLoading.value) return
    const generation = workspaceDataGeneration
    submittingInput = true
    try {
      await submitInput(generation)
    } catch (error) {
      if (generation === workspaceDataGeneration)
        ElMessage.error(error instanceof Error ? error.message : String(error))
    } finally {
      submittingInput = false
    }
  }

  // 暴露需要使用的状态和方法
  return {
    showInputDialog,
    activeTab,
    serialPort,
    serialBaudRate,
    serialDataBits,
    serialStopBits,
    serialParity,
    serialRts,
    serialDtr,
    serialAdvanced,
    filePath,
    fileIsMcap,
    fileIsRtcmSpp,
    rtcmSppCaptureTime,
    fileIsMcapPartSlice,
    fileInputLoading,
    selectedFileCount,
    fileTimeTag,
    fileReplaySpeed,
    fileStartOffset,
    fileSampleInterval,
    filePositionBytes,
    networkIp,
    networkPort,
    networkProtocol,
    networkLoop,
    sourceParser,
    sourceFormat,
    sourceDetectedFormat,
    sourceFormatAttempted,
    dataFormatSession,
    sourceRegexPattern,
    activeDataParser,
    serialPorts,
    baudRates,
    dataBits,
    stopBits,
    parities,
    deviceConnected,
    deviceConnecting,
    activeSource,
    logRecordingActive,
    logRecordingAvailable,
    logRecordingPath,
    recordingHandoff,
    globalDevice,
    isDragOver,
    handleDragOver,
    handleDragEnter,
    handleDragLeave,
    handleDrop,
    selectTargetFile,
    selectFilePath,
    handleInputSubmit,
    inputDialog,
    openCurrDevice,
    cancelNetworkConnect,
    closeCurrDevice,
    loadGnssSolutionHandoff,
    loadTextFileHandoff,
    removeCurrDevice,
    toggleLogRecording,
    searchSerialPorts,
  }
}
