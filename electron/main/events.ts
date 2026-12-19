import fs from 'node:fs'
import { BrowserWindow, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { LogRecordingService } from './services/LogRecordingService'
import {
  PrimaryConnection,
  type PrimarySession,
  type Transport,
} from './services/PrimaryConnection'
import { idleInjectionStatus } from '../../src/core/data/DataInjection'
import { EMPTY_IAP_SNAPSHOT } from '../../src/core/iap/IapUpgrade'
import { SerialPortService, type SerialPortOptions } from './services/SerialPortService'
import { DataInjectionService, type InjectionTarget } from './services/DataInjectionService'
import type { DataInjectionSettings } from '../../src/core/data/DataInjection'
import { fetchNtripMountpoints } from './services/NtripSourceTableService'
import type { NtripCasterOptions } from '../../src/core/data/NtripSourceTable'
import { IapUpgradeService } from './services/IapUpgradeService'
import type { IapUpgradeRequest } from '../../src/core/iap/IapUpgrade'
import {
  NetworkConnectionService,
  type NetworkConnectionOptions,
} from './services/NetworkConnectionService'
import {
  CameraCommandService,
  encodeCameraCommand,
  type CameraCommandRequest,
  type CameraCommandResult,
} from './services/CameraCommandService'
import { CameraCalibrationService } from './services/CameraCalibrationService'
import { CameraSshMeasurementChannel } from './services/CameraSshMeasurementChannel'
import { chooseOpenFiles } from './dialogs'
import {
  ReadParamsSniffer,
  type CameraParamSnapshot,
} from '../../src/core/camera/CameraParamReadback'
import { CameraResponseFramer } from '../../src/core/camera/CameraResponseFramer'

const serialService = new SerialPortService()
const networkService = new NetworkConnectionService()
let controlResponseFramer: CameraResponseFramer | undefined
export const logRecordingService = new LogRecordingService()
const primary = new PrimaryConnection(stopPrimary, (session) => {
  if (session.transport === 'network') networkService.cancelPending()
  else serialService.cancelPending()
})

function injectionTarget(): InjectionTarget | undefined {
  const session = primary.current
  if (!session?.ready || iapUpgradeService.isActive()) return
  const { owner, transport, connectionId, path } = session
  return {
    id: `${transport}:${connectionId}`,
    label: path,
    serialPath: transport === 'serial' ? path : undefined,
    write: async (data) => {
      primary.require(owner, transport, connectionId)
      await (transport === 'serial' ? serialService : networkService).sendBuffer(data)
    },
  }
}

const dataInjectionService = new DataInjectionService(injectionTarget, (status) => {
  primary.current?.owner.send('data-injection-status', status)
})
function forwardPrimaryBytes(source: Transport, data: Uint8Array): void {
  const active = primary.current
  if (active?.transport !== source) return
  logRecordingService.write(active.owner.id, data)
  dataInjectionService.receivePrimary(data)
  active.owner.send('source-data-bytes', source, data, active.connectionId)
}
serialService.onRawData((data) => forwardPrimaryBytes('serial', data))
networkService.onRawData((data) => forwardPrimaryBytes('network', data))

async function stopPrimary(session: PrimarySession): Promise<void> {
  const upgrading = iapUpgradeService.cancelAndWait()
  const recording = logRecordingService.stop(session.owner.id)
  const stopping = dataInjectionService
    .stop()
    .catch((error) => console.error('停止注入失败', error))
  const results = await Promise.allSettled([
    closeTransport(session),
    stopping,
    recording,
    upgrading,
  ])
  if (!session.owner.isDestroyed())
    session.owner.send('data-injection-status', idleInjectionStatus())
  for (const result of results) {
    if (result.status === 'rejected') throw result.reason
  }
}

async function closeTransport(session: PrimarySession): Promise<void> {
  if (session.transport === 'serial') {
    await serialService.close({ path: session.path })
  } else {
    calibrationSession = undefined
    controlResponseFramer?.reset()
    controlResponseFramer = undefined
    if (readbackSniffer) settleReadback(undefined, new Error('控制连接已断开'))
    cameraCalibrationService.stopForControlLinkChange('控制连接已断开，设备参数需人工核实')
    await networkService.close()
  }
}

export function requireRecordingSource(event: IpcMainInvokeEvent, connectionId: number): void {
  const active = primary.current
  if (!active) throw new Error('请先连接串口或网络设备。文本请从消息面板导出。')
  primary.require(event.sender, active.transport, connectionId)
}

export function shutdownPrimary(): Promise<void> {
  return primary.shutdown()
}

function startDataInjection(
  event: IpcMainInvokeEvent,
  settings: DataInjectionSettings,
  connectionId: number,
) {
  const session = primary.current
  if (!session) throw new Error('请先在本窗口连接数据源 A')
  primary.require(event.sender, session.transport, connectionId)
  return dataInjectionService.start(settings)
}

const cameraCommandService = new CameraCommandService({
  write: (packet) => networkService.sendTcp(packet),
})

async function sendCameraControlCommand(
  request: CameraCommandRequest,
): Promise<CameraCommandResult> {
  const framer = controlResponseFramer
  framer?.request(request.subCommand)
  try {
    return await cameraCommandService.send(request)
  } catch (error) {
    framer?.cancelRequest(request.subCommand)
    throw error
  }
}

const measurementChannel = new CameraSshMeasurementChannel()
let cameraStreamServiceRef:
  { listActive(): Array<{ url: string; ownerWindowId: number }> } | undefined

/** index.ts 注入相机流服务引用, 供连接总览查询 RTSP 会话状态 */
export function setCameraStreamServiceRef(ref: {
  listActive(): Array<{ url: string; ownerWindowId: number }>
}): void {
  cameraStreamServiceRef = ref
}

let calibrationSession: PrimarySession | undefined
export function bindCameraControl(event: IpcMainInvokeEvent) {
  calibrationSession = requireControlOwner(event)
}
export function stopCameraMeasurement() {
  return measurementChannel.stopAndVerify()
}
function calibrationControl() {
  if (!calibrationSession || calibrationSession !== primary.current)
    throw new Error('相机控制连接已改变')
  return calibrationSession
}

const cameraCalibrationService = new CameraCalibrationService({
  now: () => performance.now(),
  tcpTarget: () =>
    calibrationSession && primary.current === calibrationSession
      ? networkService.getTcpTarget()
      : undefined,
  writeParams: async (content) => {
    calibrationControl()
    await sendCameraControlCommand({ subCommand: 'set_params', content, contentFormat: 'text' })
  },
  // 标定开关（2026-10 固件新增）：1 = 串口全量上报跟踪目标，0 = 跟随目标 + ≤1.5 m 非跟随目标；设备重启后默认 0
  writeCalibSwitch: async (enabled) => {
    const value = enabled ? 1 : 0
    // 自动写入也进入相机消息区；设备应答本身不带 1/0，无法从应答还原设置值。
    calibrationControl().owner.send('camera-calibration-switch-write', value)
    await sendCameraControlCommand({
      subCommand: 'set_calibParam',
      content: String(value),
      contentFormat: 'text',
    })
  },
  startMeasurement: async (access) => {
    await measurementChannel.start(access, {
      onText: (text) => cameraCalibrationService.receive(text),
      onStatus: (state, detail) => cameraCalibrationService.measurementState(state, detail),
      onError: (message) => cameraCalibrationService.measurementFailed(message),
    })
  },
  stopMeasurement: () => measurementChannel.stopAndVerify(),
})

// ---- read_params 回读：8080 连接上的应答嗅探（标定期间控制通道独占，无并发竞争） ----
const controlDecoder = new TextDecoder('utf-8')
let readbackSniffer: ReadParamsSniffer | undefined
let readbackSettled: ((snapshot: CameraParamSnapshot) => void) | undefined
let readbackFailed: ((error: Error) => void) | undefined
let readbackTimer: ReturnType<typeof setTimeout> | undefined

function settleReadback(snapshot?: CameraParamSnapshot, error?: Error): void {
  const resolve = readbackSettled
  const reject = readbackFailed
  readbackSniffer = undefined
  readbackSettled = undefined
  readbackFailed = undefined
  if (readbackTimer) clearTimeout(readbackTimer)
  readbackTimer = undefined
  if (error) reject?.(error)
  else if (snapshot) resolve?.(snapshot)
  else reject?.(new Error('read_params 应答为空'))
}

async function readbackParams(): Promise<CameraParamSnapshot> {
  if (readbackSniffer) throw new Error('已有 read_params 回读请求进行中')
  if (!networkService.getTcpTarget()) throw new Error('相机控制连接不可用，无法回读参数')
  const packet = encodeCameraCommand({
    subCommand: 'read_params',
    content: '1',
    contentFormat: 'text',
  }).packet
  return new Promise<CameraParamSnapshot>((resolve, reject) => {
    readbackSniffer = new ReadParamsSniffer()
    readbackSettled = resolve
    readbackFailed = reject
    readbackTimer = setTimeout(
      () => settleReadback(undefined, new Error('回读超时：设备未响应 read_params')),
      2500,
    )
    const framer = controlResponseFramer
    framer?.request('read_params')
    networkService.sendTcp(packet).catch((error) => {
      framer?.cancelRequest('read_params')
      settleReadback(undefined, error instanceof Error ? error : new Error(String(error)))
    })
  })
}

networkService.onRawData((chunk) => {
  const text = controlDecoder.decode(chunk, { stream: true })
  if (readbackSniffer) {
    const parsed = readbackSniffer.push(text)
    if (parsed) settleReadback(parsed)
  }
})
const iapUpgradeService = new IapUpgradeService(serialService)

export interface SendDataChunkRequest {
  data: string
  format: 'hex' | 'ascii'
  transport: Transport
  connectionId: number
}

const eventsMap = {
  'data-injection-mountpoints': (_event: IpcMainInvokeEvent, options: NtripCasterOptions) =>
    fetchNtripMountpoints(options),
  'data-injection-start': startDataInjection,
  'data-injection-stop': (event: IpcMainInvokeEvent, connectionId: number) => {
    const session = primary.current
    if (!session) return idleInjectionStatus()
    primary.require(event.sender, session.transport, connectionId)
    return dataInjectionService.stop()
  },
  'data-injection-status': (event: IpcMainInvokeEvent) =>
    primary.current?.owner.id === event.sender.id
      ? dataInjectionService.getStatus()
      : idleInjectionStatus(),
  'data-injection-clear-target': (event: IpcMainInvokeEvent, connectionId: number) => {
    const session = primary.current
    if (session?.owner.id === event.sender.id && session.connectionId === connectionId)
      return dataInjectionService.stop()
  },
  'console-to-node': consoleToNode,
  'search-serial-ports': searchSerialPorts,
  'open-serial-port': openSerialPort,
  'close-serial-port': closeSerialPort,
  'serial-data-format': changeSerialDataFormat,
  'open-network-connection': openNetworkConnection,
  'close-network-connection': closeNetworkConnection,
  'network-connect-cancel': cancelNetworkConnect,
  'camera-stream-sessions': () => cameraStreamServiceRef?.listActive() ?? [],
  'camera-command-send': sendCameraCommand,
  'camera-calibration-read-params': readCameraParams,
  'send-data-chunk': sendDataChunk,
  'iap-upgrade-start': startIapUpgrade,
  'iap-upgrade-cancel': cancelIapUpgrade,
  'iap-upgrade-snapshot': getIapUpgradeSnapshot,
  'open-file-dialog': openFileDialog,
  'read-file-utf8': readFileUtf8,
  'read-file-event': readFileEvent,
}

function consoleToNode(_event: IpcMainEvent, message: string) {
  console.log('From Renderer:', message)
}

function searchSerialPorts() {
  return serialService.listPorts()
}

function openSerialPort(event: IpcMainInvokeEvent, options: SerialPortOptions, format = 'ascii') {
  return primary.open(event.sender, 'serial', options.path, (session) => {
    serialService.setDataFormat(format)
    return serialService.open(options, {
      onData: (data) => {
        if (primary.current === session)
          session.owner.send('serial-data-to-renderer', data, session.connectionId)
      },
      onDisconnected: (path) => {
        if (primary.current !== session) return
        primary.disconnected(session)
        session.owner.send('serial-disconnected', { path, connectionId: session.connectionId })
      },
    })
  })
}

async function closeSerialPort(
  event: IpcMainInvokeEvent,
  options: SerialPortOptions,
  connectionId: number,
) {
  const session = primary.current
  if (
    session?.owner.id === event.sender.id &&
    session.transport === 'serial' &&
    session.path === options.path &&
    session.connectionId === connectionId
  )
    await primary.close(session)
}

function changeSerialDataFormat(event: IpcMainEvent, format: string, connectionId: number) {
  const active = primary.current
  if (active?.owner.id !== event.sender.id || active.connectionId !== connectionId) return
  if (active.transport === 'serial') serialService.setDataFormat(format)
  else networkService.setDataFormat(format)
}

function openNetworkConnection(
  event: IpcMainInvokeEvent,
  options: NetworkConnectionOptions,
  format = 'ascii',
  openToken?: string,
) {
  const label = `${options.protocol.toUpperCase()} ${options.host}:${options.port}`
  return primary.open(
    event.sender,
    'network',
    label,
    (session) => {
      networkService.setDataFormat(format)
      const framer = new CameraResponseFramer((text) => {
        if (primary.current === session)
          session.owner.send('network-data-to-renderer', text, session.connectionId)
      })
      controlResponseFramer = framer
      return networkService.open(options, {
        onData: (data) => framer.push(data),
        onDisconnected: (connection, reason) => {
          if (primary.current !== session) return
          primary.disconnected(session)
          session.owner.send('network-disconnected', {
            ...connection,
            reason,
            connectionId: session.connectionId,
          })
        },
      })
    },
    openToken,
  )
}

async function cancelNetworkConnect(event: IpcMainInvokeEvent, openToken: string) {
  const session = primary.current
  // The TCP handshake may have completed while its invoke result was still in flight.
  if (
    openToken &&
    session?.transport === 'network' &&
    session.owner.id === event.sender.id &&
    session.openToken === openToken
  )
    await primary.close(session)
}

async function closeNetworkConnection(event: IpcMainInvokeEvent, connectionId: number) {
  const session = primary.current
  if (
    session?.transport === 'network' &&
    session.owner.id === event.sender.id &&
    session.connectionId === connectionId
  )
    await primary.close(session)
}

export function requireControlOwner(event: IpcMainInvokeEvent): PrimarySession {
  const active = primary.current
  if (!active) throw new Error('请在当前窗口连接相机')
  return primary.require(event.sender, 'network', active.connectionId)
}

function sendCameraCommand(event: IpcMainInvokeEvent, request: CameraCommandRequest) {
  const active = requireControlOwner(event)
  return cameraCalibrationService.manual(() => {
    primary.require(event.sender, 'network', active.connectionId)
    return sendCameraControlCommand(request)
  })
}

function readCameraParams(event: IpcMainInvokeEvent) {
  const active = requireControlOwner(event)
  return cameraCalibrationService.manual(() => {
    primary.require(event.sender, 'network', active.connectionId)
    return readbackParams()
  })
}

async function sendDataChunk(
  event: IpcMainInvokeEvent,
  request: SendDataChunkRequest,
): Promise<void> {
  const { data, format, transport, connectionId } = request
  primary.require(event.sender, transport, connectionId)
  if (
    typeof data !== 'string' ||
    !data.length ||
    (format !== 'ascii' && format !== 'hex') ||
    (format === 'hex' && !/^(?:[0-9a-f]{2})+$/i.test(data))
  )
    throw new Error('无效的发送数据')
  if (transport === 'network') {
    await cameraCalibrationService.manual(() => {
      primary.require(event.sender, transport, connectionId)
      return networkService.send(data, format)
    })
  } else {
    if (iapUpgradeService.isActive()) throw new Error('固件升级期间串口被占用')
    await serialService.send(data, format)
  }
}

async function startIapUpgrade(
  event: IpcMainInvokeEvent,
  request: IapUpgradeRequest,
  connectionId: number,
) {
  primary.require(event.sender, 'serial', connectionId)
  await dataInjectionService.stop()
  primary.require(event.sender, 'serial', connectionId)
  return iapUpgradeService.start(event.sender, request)
}

function cancelIapUpgrade(event: IpcMainInvokeEvent, connectionId: number) {
  primary.require(event.sender, 'serial', connectionId)
  iapUpgradeService.cancel()
}

function getIapUpgradeSnapshot(event: IpcMainInvokeEvent) {
  return primary.current?.owner.id === event.sender.id
    ? iapUpgradeService.getSnapshot()
    : EMPTY_IAP_SNAPSHOT
}

function openFileDialog(
  event: IpcMainInvokeEvent,
  request?: { scope?: string; filters?: { name: string; extensions: string[] }[]; multi?: boolean },
) {
  const target = BrowserWindow.fromWebContents(event.sender)
  return chooseOpenFiles(target, request?.scope ?? '', {
    filters: request?.filters,
    multi: request?.multi === true,
  })
}

function readFileUtf8(_event: IpcMainInvokeEvent, filePath: string): Promise<string> {
  return fs.promises.readFile(filePath, 'utf8')
}

async function readFileEvent(event: IpcMainInvokeEvent, filePath: string) {
  try {
    const fileContent = await fs.promises.readFile(filePath, 'utf8')
    event.sender.send('read-file-success', fileContent)
  } catch (error) {
    event.sender.send('read-file-error', error instanceof Error ? error.message : String(error))
  }
}

export { eventsMap, iapUpgradeService, cameraCalibrationService, dataInjectionService }
