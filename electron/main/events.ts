import fs from 'node:fs'
import { BrowserWindow, webContents, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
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
import { ReadParamsSniffer, type CameraParamSnapshot } from '../../src/core/camera/CameraParamReadback'
import { CameraResponseFramer } from '../../src/core/camera/CameraResponseFramer'

const serialService = new SerialPortService()
const networkService = new NetworkConnectionService()
let controlResponseFramer: CameraResponseFramer | undefined
let primaryTransport: 'serial' | 'network' | undefined
let primaryOwnerId: number | undefined
let primaryGeneration = 0

function injectionTarget(): InjectionTarget | undefined {
  if (primaryTransport === 'serial') {
    const options = serialService.getConnectionInfo()
    if (options) return {
      id: `serial:${primaryGeneration}`, label: options.path, serialPath: options.path,
      write: (data) => serialService.sendBuffer(data),
    }
  }
  if (primaryTransport === 'network') {
    const options = networkService.getConnectionInfo()
    if (options) return {
      id: `network:${primaryGeneration}`, label: `${options.protocol.toUpperCase()} ${options.host}:${options.port}`,
      write: (data) => networkService.sendBuffer(data),
    }
  }
}

const dataInjectionService = new DataInjectionService(injectionTarget, (status) => {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed() && !window.webContents.isDestroyed())
      window.webContents.send('data-injection-status', status)
  }
})
function forwardPrimaryBytes(source: 'serial' | 'network', data: Uint8Array): void {
  if (primaryTransport !== source) return
  dataInjectionService.receivePrimary(data)
  const target = primaryOwnerId === undefined ? undefined : webContents.fromId(primaryOwnerId)
  if (target && !target.isDestroyed()) target.send('source-data-bytes', source, data)
}
serialService.onRawData((data) => forwardPrimaryBytes('serial', data))
networkService.onRawData((data) => forwardPrimaryBytes('network', data))

async function invalidateInjectionTarget(): Promise<void> {
  primaryTransport = undefined
  ++primaryGeneration
  await dataInjectionService.stop()
}

const injectionOwners = new Set<number>()
async function startDataInjection(event: IpcMainInvokeEvent, settings: DataInjectionSettings) {
  const ownerId = event.sender.id
  if (primaryOwnerId !== ownerId)
    throw new Error('Connect Data source A in this window before starting injection')
  if (!injectionOwners.has(ownerId)) {
    injectionOwners.add(ownerId)
    event.sender.once('destroyed', () => {
      injectionOwners.delete(ownerId)
      if (primaryOwnerId === ownerId) void invalidateInjectionTarget()
    })
  }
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
let cameraStreamServiceRef: { listActive(): Array<{ url: string; ownerWindowId: number }> } | undefined

/** index.ts 注入相机流服务引用, 供连接总览查询 RTSP 会话状态 */
export function setCameraStreamServiceRef(ref: { listActive(): Array<{ url: string; ownerWindowId: number }> }): void {
  cameraStreamServiceRef = ref
}

const cameraCalibrationService = new CameraCalibrationService({
  now: () => performance.now(),
  tcpTarget: () => networkService.getTcpTarget(),
  writeParams: async (content) => {
    await sendCameraControlCommand({ subCommand: 'set_params', content, contentFormat: 'text' })
  },
  // 标定开关（2026-10 固件新增）：1 = 串口全量上报跟踪目标，0 = 跟随目标 + ≤1.5 m 非跟随目标；设备重启后默认 0
  writeCalibSwitch: async (enabled) => {
    const value = enabled ? 1 : 0
    // 自动写入也进入相机消息区；设备应答本身不带 1/0，无法从应答还原设置值。
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed() && !window.webContents.isDestroyed())
        window.webContents.send('camera-calibration-switch-write', value)
    }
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
    readbackTimer = setTimeout(() => settleReadback(undefined, new Error('回读超时：设备未响应 read_params')), 2500)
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
  transport: 'serial' | 'network'
}

const eventsMap = {
  'data-injection-mountpoints': (_event: IpcMainInvokeEvent, options: NtripCasterOptions) => fetchNtripMountpoints(options),
  'data-injection-start': startDataInjection,
  'data-injection-stop': () => dataInjectionService.stop(),
  'data-injection-status': () => dataInjectionService.getStatus(),
  'data-injection-clear-target': (event: IpcMainInvokeEvent) => {
    if (primaryOwnerId === event.sender.id) return invalidateInjectionTarget()
  },
  'console-to-node': consoleToNode,
  'search-serial-ports': searchSerialPorts,
  'open-serial-port': openSerialPort,
  'close-serial-port': closeSerialPort,
  'send-serial-hex-data': sendSerialHexData,
  'send-serial-ascii-data': sendSerialAsciiData,
  'serial-data-format': changeSerialDataFormat,
  'open-network-connection': openNetworkConnection,
  'close-network-connection': closeNetworkConnection,
  'network-connect-cancel': cancelNetworkConnect,
  'camera-stream-sessions': () => cameraStreamServiceRef?.listActive() ?? [],
  'send-network-hex-data': sendNetworkHexData,
  'send-network-ascii-data': sendNetworkAsciiData,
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

async function openSerialPort(event: IpcMainInvokeEvent, options: SerialPortOptions) {
  await invalidateInjectionTarget()
  const attempt = primaryGeneration
  const result = await serialService.open(options, {
    onData: (data) => event.sender.send('serial-data-to-renderer', data),
    onDisconnected: (path) => {
      if (primaryTransport === 'serial') void invalidateInjectionTarget()
      if (!event.sender.isDestroyed()) event.sender.send('serial-disconnected', { path })
    },
  })
  if (attempt === primaryGeneration) { primaryTransport = 'serial'; primaryOwnerId = event.sender.id }
  return result
}

async function closeSerialPort(_event: IpcMainInvokeEvent, options: SerialPortOptions) {
  if (primaryTransport === 'serial') await invalidateInjectionTarget()
  return serialService.close(options)
}

function sendSerialHexData(event: IpcMainEvent, data: string) {
  void sendSerialData(event, data, 'hex')
}

function sendSerialAsciiData(event: IpcMainEvent, data: string) {
  void sendSerialData(event, data, 'ascii')
}

async function sendSerialData(event: IpcMainEvent, data: string, format: 'hex' | 'ascii') {
  try {
    await serialService.send(data, format)
    event.sender.send('serial-send-success', { data })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    event.sender.send('serial-send-error', { error: message })
  }
}

function changeSerialDataFormat(_event: IpcMainEvent, format: string) {
  serialService.setDataFormat(format)
  networkService.setDataFormat(format)
}

async function openNetworkConnection(event: IpcMainInvokeEvent, options: NetworkConnectionOptions) {
  const releasing = invalidateInjectionTarget()
  const attempt = primaryGeneration
  await releasing
  if (attempt !== primaryGeneration || event.sender.isDestroyed()) return
  cameraCalibrationService.stopForControlLinkChange('控制连接正在改变，已停止自动标定（观测保持运行）')
  const framer = new CameraResponseFramer((text) => {
    if (!event.sender.isDestroyed()) event.sender.send('network-data-to-renderer', text)
  })
  controlResponseFramer?.reset()
  controlResponseFramer = framer
  const clearResponseFramer = () => {
    if (controlResponseFramer !== framer) return
    framer.reset()
    controlResponseFramer = undefined
  }
  return networkService
    .open(options, {
      onData: (data) => framer.push(data),
      onDisconnected: (connection, reason) => {
        clearResponseFramer()
        if (primaryTransport === 'network') void invalidateInjectionTarget()
        cameraCalibrationService.stopForControlLinkChange('控制连接已断开，设备参数需人工核实')
        event.sender.send('network-disconnected', { ...connection, reason })
      },
    })
    .then(() => {
      if (attempt === primaryGeneration && networkService.getConnectionInfo()) {
        primaryTransport = 'network'
        primaryOwnerId = event.sender.id
      }
    })
    .catch((error: unknown) => {
      clearResponseFramer()
      // 用户取消或被新连接顶掉属预期结局, 不作为 handler 异常刷主进程控制台;
      // 渲染端以尝试序号守卫状态, 不会把这个静默结果当成连接成功
      const message = error instanceof Error ? error.message : String(error)
      if (message.includes('已取消连接') || message.includes('连接已取消')) return
      throw error
    })
}

function cancelNetworkConnect() {
  controlResponseFramer?.reset()
  controlResponseFramer = undefined
  void invalidateInjectionTarget()
  networkService.cancelPending()
}

async function closeNetworkConnection() {
  controlResponseFramer?.reset()
  controlResponseFramer = undefined
  if (primaryTransport === 'network') await invalidateInjectionTarget()
  cameraCalibrationService.stopForControlLinkChange('控制连接已关闭，已停止自动标定（观测保持运行）')
  return networkService.close()
}

function sendNetworkHexData(event: IpcMainEvent, data: string) {
  void sendNetworkData(event, data, 'hex')
}

function sendNetworkAsciiData(event: IpcMainEvent, data: string) {
  void sendNetworkData(event, data, 'ascii')
}

async function sendNetworkData(event: IpcMainEvent, data: string, format: 'hex' | 'ascii') {
  try {
    await cameraCalibrationService.manual(() => networkService.send(data, format))
    event.sender.send('network-send-success', { data })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    event.sender.send('network-send-error', { error: message })
  }
}

function sendCameraCommand(_event: IpcMainInvokeEvent, request: CameraCommandRequest) {
  return cameraCalibrationService.manual(() => sendCameraControlCommand(request))
}

/** 渲染端主动 read_params（进入相机参数窗口/数据接入连上时自动读取一次） */
function readCameraParams() {
  return cameraCalibrationService.manual(() => readbackParams())
}

async function sendDataChunk(
  _event: IpcMainInvokeEvent,
  request: SendDataChunkRequest,
): Promise<void> {
  const { data, format, transport } = request
  if (transport === 'network') {
    await cameraCalibrationService.manual(() => networkService.send(data, format))
    return
  }
  await serialService.send(data, format)
}

async function startIapUpgrade(event: IpcMainInvokeEvent, request: IapUpgradeRequest) {
  await dataInjectionService.stop()
  return iapUpgradeService.start(event.sender, request)
}

function cancelIapUpgrade() {
  iapUpgradeService.cancel()
}

function getIapUpgradeSnapshot() {
  return iapUpgradeService.getSnapshot()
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
