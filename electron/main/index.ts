import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  shell,
  ipcMain,
  Menu,
  MessageChannelMain,
  nativeImage,
  powerSaveBlocker,
  safeStorage,
  screen,
  type Rectangle,
  type WebContents,
} from 'electron'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import ffmpegStatic from 'ffmpeg-static'
import {
  eventsMap,
  logRecordingService,
  requireRecordingSource,
  shutdownPrimary,
  bindCameraControl,
  stopCameraMeasurement,
  iapUpgradeService,
  cameraCalibrationService,
  setCameraStreamServiceRef,
  dataInjectionService,
} from './events'
import { ShutdownCoordinator } from './services/ShutdownCoordinator'
import { registerCameraCalibrationIpc } from './cameraCalibrationIpc'
import { registerCameraScriptIpc } from './cameraScriptIpc'
import { registerLidarIpc } from './lidarIpc'
import { registerGnssRawIpc } from './gnssRawIpc'
import { acceptsDetachedMessage, detachedMessage } from './services/DetachedPanelData'
import { registerRtkPostIpc } from './rtkPostIpc'
import { registerRtkNaviIpc } from './rtkNaviIpc'
import { registerAppHandoffIpc } from './appHandoffIpc'
import { parseGnssLaunch } from './gnssLaunch'
import type { GnssLaunch } from '../../src/core/handoff/AppHandoff'
import { CameraMeasurementAccessStore } from './services/CameraMeasurementAccessStore'
import { CameraScriptInjector } from './services/CameraScriptInjector'
import { CameraStreamService } from './services/CameraStreamService'
import { FilePlaybackService } from './services/FilePlaybackService'
import { TextFileStreamService } from './services/TextFileStreamService'
import { OfflineTileService } from './services/OfflineTileService'
import { UpdateService } from './services/UpdateService'
import { TerminalService } from './services/TerminalService'
import { createNodeTerminalServiceHost } from './services/TerminalServiceHost'
import { TerminalCredentialService } from './services/TerminalCredentialService'
import { registerTerminalIpc } from './terminalIpc'
import { configureDialogDirectoryMemory, showScopedSaveDialog } from './dialogs'
import { createDesktopShortcut, parseOpenComponentArg, sanitizeShortcutName } from './shortcuts'
import { decideCardWindowClose, isCloseConfirmPending } from './cardWindowClose'
import { getPanelById } from '../../src/core/panels/registry'

const require = createRequire(import.meta.url)
const __dirname = path.dirname(fileURLToPath(import.meta.url))

// 读取 package.json 获取版本号
const pkg = require('../../package.json')
const appVersion = pkg.version || 'unknown'

// The built directory structure
//
// ├─┬ dist-electron
// │ ├─┬ main
// │ │ └── index.js    > Electron-Main
// │ └─┬ preload
// │   └── index.mjs   > Preload-Scripts
// ├─┬ dist
// │ └── index.html    > Electron-Renderer
//
process.env.APP_ROOT = path.join(__dirname, '../..')

export const MAIN_DIST = path.join(process.env.APP_ROOT, 'dist-electron')
export const RENDERER_DIST = path.join(process.env.APP_ROOT, 'dist')
export const VITE_DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL

const VITE_PUBLIC = VITE_DEV_SERVER_URL ? path.join(process.env.APP_ROOT, 'public') : RENDERER_DIST
process.env.VITE_PUBLIC = VITE_PUBLIC

// Disable GPU Acceleration for Windows 7
if (os.release().startsWith('6.1')) app.disableHardwareAcceleration()

// Set application name for Windows 10+ notifications
if (process.platform === 'win32') app.setAppUserModelId(app.getName())

let win: BrowserWindow | null = null
/**
 * 桌面快捷方式冷启动标志:主窗口因 --open-component 隐藏创建。
 * 此状态下最后一个组件窗口关闭即退出应用,不在后台残留隐藏进程;
 * 主窗口被显式唤出(second-instance 无组件参数)后恢复常规模型。
 */
let mainWindowHiddenForShortcut = false
const preload = path.join(__dirname, '../preload/index.mjs')
const indexHtml = path.join(RENDERER_DIST, 'index.html')
const ffmpegExecutable = (ffmpegStatic || 'ffmpeg').replace(
  /app\.asar(?=[\\/])/,
  'app.asar.unpacked',
)
const cameraStreamService = new CameraStreamService(ffmpegExecutable)
setCameraStreamServiceRef(cameraStreamService)
const filePlaybackService = new FilePlaybackService()
const textFileStreamService = new TextFileStreamService()
const offlineTileService = new OfflineTileService()
const updateService = new UpdateService()
const terminalService = new TerminalService(
  app.getPath('userData'),
  (channel, payload) => {
    for (const target of BrowserWindow.getAllWindows()) {
      if (!target.isDestroyed()) target.webContents.send(channel, payload)
    }
  },
  createNodeTerminalServiceHost(),
)
const terminalCredentialService = new TerminalCredentialService(
  app.getPath('userData'),
  safeStorage,
)
configureDialogDirectoryMemory(app.getPath('userData'))
registerTerminalIpc(terminalService, terminalCredentialService)
const cameraMeasurementStore = new CameraMeasurementAccessStore(app.getPath('userData'))
const disposeCalibration = registerCameraCalibrationIpc(
  cameraCalibrationService,
  cameraMeasurementStore,
  bindCameraControl,
)
const cameraScriptInjector = new CameraScriptInjector()
registerCameraScriptIpc(cameraScriptInjector, cameraMeasurementStore)
registerLidarIpc()
const mixedFileExport = registerGnssRawIpc()
registerRtkPostIpc()
registerRtkNaviIpc()
registerAppHandoffIpc()
// 自定义瓦片协议必须在 app ready 之前注册为 privileged scheme
offlineTileService.registerPrivilegedScheme()
const cameraStreamOwners = new Set<number>()
const filePlaybackOwners = new Set<number>()
const textFileStreamOwners = new Set<number>()
const logRecordingOwners = new Set<number>()

type WindowResizeEdge =
  'top' | 'right' | 'bottom' | 'left' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
const resizeIntervals = new Map<number, ReturnType<typeof setInterval>>()
interface DetachedPanel {
  originWebContentsId: number
  windowId: string
  componentName?: string
  closeInProgress?: boolean
  closeConfirmed?: boolean
}

const detachedPanels = new Map<number, DetachedPanel>()

function getWindowState(target: BrowserWindow) {
  return {
    maximized: target.isMaximized(),
    alwaysOnTop: target.isAlwaysOnTop(),
  }
}

function sendWindowState(target: BrowserWindow) {
  if (!target.webContents.isDestroyed()) {
    target.webContents.send('window-state-changed', getWindowState(target))
  }
}

function configureWebTitleBar(target: BrowserWindow) {
  target.on('maximize', () => sendWindowState(target))
  target.on('unmaximize', () => sendWindowState(target))
  target.on('enter-full-screen', () => sendWindowState(target))
  target.on('leave-full-screen', () => sendWindowState(target))
}

function stopWindowResize(webContentsId: number) {
  const interval = resizeIntervals.get(webContentsId)
  if (interval) clearInterval(interval)
  resizeIntervals.delete(webContentsId)
}

ipcMain.handle('window-get-state', (event) => {
  const target = BrowserWindow.fromWebContents(event.sender)
  return target ? getWindowState(target) : { maximized: false, alwaysOnTop: false }
})

ipcMain.handle('window-minimize', (event) => {
  BrowserWindow.fromWebContents(event.sender)?.minimize()
})

ipcMain.handle('window-toggle-maximize', (event) => {
  const target = BrowserWindow.fromWebContents(event.sender)
  if (!target) return false
  if (target.isMaximized()) target.unmaximize()
  else target.maximize()
  return target.isMaximized()
})

ipcMain.handle('window-toggle-always-on-top', (event) => {
  const target = BrowserWindow.fromWebContents(event.sender)
  if (!target || !detachedPanels.has(target.id)) return false
  const next = !target.isAlwaysOnTop()
  target.setAlwaysOnTop(next)
  sendWindowState(target)
  return next
})

ipcMain.handle('window-restore-detached-panel', (event) => {
  const target = BrowserWindow.fromWebContents(event.sender)
  if (!target) return false
  const detachedPanel = detachedPanels.get(target.id)
  if (!detachedPanel) return false

  const origin = BrowserWindow.getAllWindows().find(
    (candidate) => candidate.webContents.id === detachedPanel.originWebContentsId,
  )
  if (!origin || origin.isDestroyed()) return false
  origin.webContents.send('restore-detached-panel', { windowId: detachedPanel.windowId })
  origin.show()
  origin.focus()
  detachedPanels.delete(target.id)
  target.close()
  return true
})

ipcMain.handle('window-close', (event) => {
  BrowserWindow.fromWebContents(event.sender)?.close()
})

// ---- Terminal 组件独立窗口关闭确认:主进程拦截 close 并推送 card-window-close-request,
// 渲染进程(CardWindow.vue)弹应用内确认框,再经 card-window-close-response 回报结果 ----

/** 渲染进程挂载后主动补查挂起的关闭确认,覆盖推送早于监听器注册的时序 */
ipcMain.handle('card-window-close-request-pending', (event) => {
  const target = BrowserWindow.fromWebContents(event.sender)
  const detachedPanel = target ? detachedPanels.get(target.id) : undefined
  return isCloseConfirmPending(detachedPanel)
})

ipcMain.handle('card-window-close-response', async (event, confirmed: unknown) => {
  const target = BrowserWindow.fromWebContents(event.sender)
  if (!target) return
  const detachedPanel = detachedPanels.get(target.id)
  // 只接受 Terminal 面板确有挂起确认的回报,忽略重复或越权调用
  if (!isCloseConfirmPending(detachedPanel)) return
  detachedPanel.closeInProgress = false
  if (confirmed !== true) return
  await terminalService.closeAll()
  detachedPanel.closeConfirmed = true
  target.close()
})

ipcMain.handle('window-resize-start', (event, edge: WindowResizeEdge) => {
  const target = BrowserWindow.fromWebContents(event.sender)
  const allowedEdges: WindowResizeEdge[] = [
    'top',
    'right',
    'bottom',
    'left',
    'top-left',
    'top-right',
    'bottom-left',
    'bottom-right',
  ]
  if (!target || target.isMaximized() || !allowedEdges.includes(edge)) return

  stopWindowResize(event.sender.id)
  const initialBounds = target.getBounds()
  const initialCursor = screen.getCursorScreenPoint()
  const [minWidth, minHeight] = target.getMinimumSize()

  const interval = setInterval(() => {
    if (target.isDestroyed()) {
      stopWindowResize(event.sender.id)
      return
    }

    const cursor = screen.getCursorScreenPoint()
    const deltaX = cursor.x - initialCursor.x
    const deltaY = cursor.y - initialCursor.y
    const fromLeft = edge.includes('left')
    const fromRight = edge.includes('right')
    const fromTop = edge.includes('top')
    const fromBottom = edge.includes('bottom')
    const width = Math.max(
      minWidth || 640,
      initialBounds.width + (fromRight ? deltaX : fromLeft ? -deltaX : 0),
    )
    const height = Math.max(
      minHeight || 480,
      initialBounds.height + (fromBottom ? deltaY : fromTop ? -deltaY : 0),
    )

    target.setBounds({
      x: fromLeft ? initialBounds.x + initialBounds.width - width : initialBounds.x,
      y: fromTop ? initialBounds.y + initialBounds.height - height : initialBounds.y,
      width,
      height,
    })
  }, 16)

  resizeIntervals.set(event.sender.id, interval)
})

ipcMain.handle('window-resize-stop', (event) => {
  stopWindowResize(event.sender.id)
})

ipcMain.handle('camera-stream-start', (event, url: unknown) => {
  const { sender } = event
  const ownerId = sender.id
  if (!cameraStreamOwners.has(ownerId)) {
    cameraStreamOwners.add(ownerId)
    event.sender.once('destroyed', () => {
      cameraStreamService.stop(ownerId)
      cameraStreamOwners.delete(ownerId)
    })
  }
  return cameraStreamService.start(ownerId, url, {
    isDestroyed: () => sender.isDestroyed(),
    send: (channel, payload) => sender.send(channel, payload),
    openPort(connection) {
      const { port1, port2 } = new MessageChannelMain()
      sender.postMessage('camera-stream-port', connection, [port2])
      return port1
    },
  })
})

ipcMain.handle('camera-stream-stop', (event) => {
  cameraStreamService.stop(event.sender.id)
})

ipcMain.handle('file-playback-start', (event, request) => {
  if (!filePlaybackOwners.has(event.sender.id)) {
    filePlaybackOwners.add(event.sender.id)
    event.sender.once('destroyed', () => {
      void filePlaybackService.stop(event.sender.id, false)
      filePlaybackOwners.delete(event.sender.id)
    })
  }
  return filePlaybackService.start(event.sender.id, request, event.sender)
})

ipcMain.handle('file-playback-stop', (event) => filePlaybackService.stop(event.sender.id))
ipcMain.handle('file-playback-checkpoints', (_event, request) =>
  filePlaybackService.readCheckpoints(request),
)
ipcMain.handle('text-file-stream-open', (event, request) => {
  if (!textFileStreamOwners.has(event.sender.id)) {
    textFileStreamOwners.add(event.sender.id)
    event.sender.once('destroyed', () => {
      void textFileStreamService.closeOwner(event.sender.id)
      textFileStreamOwners.delete(event.sender.id)
    })
  }
  return textFileStreamService.start(event.sender.id, request)
})
ipcMain.handle('text-file-stream-read', (event, requestId) =>
  textFileStreamService.read(event.sender.id, requestId),
)
ipcMain.handle('text-file-stream-close', (event, requestId) =>
  textFileStreamService.close(event.sender.id, requestId),
)

ipcMain.handle('log-recording-start', async (event, connectionId: number, bytes: 4 | 8) => {
  requireRecordingSource(event, connectionId)
  const targetWindow = BrowserWindow.fromWebContents(event.sender)
  const options = {
    title: '录制接收的原始字节',
    defaultPath: createDefaultLogName(),
    filters: [
      { name: '日志文件', extensions: ['log'] },
      { name: '所有文件', extensions: ['*'] },
    ],
  }
  const result = await showScopedSaveDialog(targetWindow, 'data-access-log-recording', options)
  if (result.canceled || !result.filePath) return { started: false }

  requireRecordingSource(event, connectionId)
  if (!logRecordingOwners.has(event.sender.id)) {
    logRecordingOwners.add(event.sender.id)
    event.sender.once('destroyed', () => {
      void logRecordingService.stop(event.sender.id, false)
      logRecordingOwners.delete(event.sender.id)
    })
  }
  await logRecordingService.start(event.sender.id, result.filePath, event.sender, bytes)
  return { started: true, path: result.filePath }
})

ipcMain.handle('log-recording-stop', (event) => logRecordingService.stop(event.sender.id))

// 版本更新:偏好由渲染端持久化并在初始化时传入,状态经 'update-status-changed' 推送
ipcMain.handle('update-check', () => updateService.checkForUpdates())
ipcMain.handle('update-download', () => updateService.downloadUpdate())
ipcMain.handle('update-quit-and-install', async () => {
  await shutdown.run()
  updateService.quitAndInstall()
})
ipcMain.handle('clipboard-read-text', () => clipboard.readText())
ipcMain.handle('clipboard-write-text', (_event, text: string) => clipboard.writeText(text))
ipcMain.on('update-set-prefs', (_event, prefs) => updateService.applyPrefs(prefs))

function createDefaultLogName(): string {
  const now = new Date()
  const digits = (value: number) => String(value).padStart(2, '0')
  return `nav-tools-${now.getFullYear()}${digits(now.getMonth() + 1)}${digits(now.getDate())}-${digits(
    now.getHours(),
  )}${digits(now.getMinutes())}${digits(now.getSeconds())}.log`
}

// Only the target renderer can take its files, once. Paths never enter the URL.
const gnssLaunches = new WeakMap<WebContents, GnssLaunch>()
ipcMain.handle('take-gnss-launch', (event) => {
  if (event.senderFrame !== event.sender.mainFrame) return
  const launch = gnssLaunches.get(event.sender)
  gnssLaunches.delete(event.sender)
  return launch
})

function loadApplication(window: BrowserWindow, id?: string, launch?: GnssLaunch) {
  if (launch) gnssLaunches.set(window.webContents, launch)
  const hash = id ? `app/${id}` : ''
  if (VITE_DEV_SERVER_URL) {
    return window.loadURL(hash ? `${VITE_DEV_SERVER_URL}#${hash}` : VITE_DEV_SERVER_URL)
  }
  return window.loadFile(indexHtml, hash ? { hash } : undefined)
}

function showLaunchError(error: unknown) {
  dialog.showErrorBox('Nav-Tools · GNSS', error instanceof Error ? error.message : String(error))
}

async function createWindow(options?: { hidden?: boolean; launch?: GnssLaunch }) {
  win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    frame: false,
    backgroundColor: '#f3f5f7',
    title: `Nav-Tools ${appVersion}`,
    icon: path.join(VITE_PUBLIC, 'favicon.ico'),
    // 桌面快捷方式冷启动时主窗口隐藏创建:渲染进程照常工作(数据路由/自动重连),
    // 但不出现在桌面与任务栏,用户只看到组件独立窗口
    show: !options?.hidden,
    webPreferences: {
      preload,
      // Warning: Enable nodeIntegration and disable contextIsolation is not secure in production
      // nodeIntegration: true,

      // Consider using contextBridge.exposeInMainWorld
      // Read more: https://docs/develop-advanced/security#security-checklist
      contextIsolation: true,
    },
  })
  configureWebTitleBar(win)
  // 更新状态推送到主窗口
  updateService.attach(win.webContents)

  void loadApplication(win, options?.launch ? 'gnss' : undefined, options?.launch)

  // Test actively push message to the Electron-Renderer
  win.webContents.on('did-finish-load', () => {
    win?.webContents.send('main-process-message', new Date().toLocaleString())
  })

  // Make all links open with the browser, not with the application
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https:')) shell.openExternal(url)
    return { action: 'deny' }
  })

  // win.webContents.on('will-navigate', (event, url) => { }) #344

  // 监听窗口关闭事件，在关闭前保存数据
  let isForceClose = false
  win.on('close', (event) => {
    if (!isForceClose && win) {
      event.preventDefault()
      // 发送保存请求到渲染进程
      win.webContents.send('save-app-mode')
      // 给渲染进程一点时间处理保存操作，然后强制关闭
      setTimeout(() => {
        isForceClose = true
        win?.close()
      }, 100)
    }
  })
}

app.whenReady().then(() => {
  // app ready 后注册瓦片协议 handler 与离线瓦片目录查询 IPC
  offlineTileService.registerHandler()
  ipcMain.handle('get-offline-tiles-dir', () => offlineTileService.getTilesDir())
  ipcMain.on('map-tile-track-update', (_event, points: unknown) => {
    // OfflineTileService performs the coordinate, quality and payload-size
    // validation before the route is used for any cache decision.
    offlineTileService.updateTrack(points)
  })

  // 桌面快捷方式冷启动:主窗口隐藏创建(数据路由等渲染侧职责照常),
  // 桌面上只出现快捷方式指向的组件独立窗口
  let launch: GnssLaunch | undefined
  try {
    launch = parseGnssLaunch(process.argv)
  } catch (error) {
    showLaunchError(error)
    app.quit()
    return
  }
  const startupComponent = launch ? undefined : parseOpenComponentArg(process.argv)
  mainWindowHiddenForShortcut = Boolean(startupComponent)
  createWindow({ hidden: mainWindowHiddenForShortcut, launch })
  Menu.setApplicationMenu(null)

  if (startupComponent) openComponentStandalone(startupComponent)

  // 注册获取版本号的 IPC 处理器
  ipcMain.handle('get-app-version', () => {
    return appVersion
  })
  // 阻止系统因空闲而挂起 GPU/CPU
  powerSaveBlocker.start('prevent-app-suspension')
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
  app.commandLine.appendSwitch('disable-background-timer-throttling')
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
})

// 单实例:数据接入/设备连接由主窗口持有,多实例会互相抢占;
// 双击桌面快捷方式时把 --open-component 转发给已运行实例直接开窗
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', (_event, argv) => {
    try {
      const launch = parseGnssLaunch(argv)
      if (launch) {
        void openApplicationWindow({ id: 'gnss', name: 'GNSS' }, launch).catch(showLaunchError)
        return
      }
    } catch (error) {
      showLaunchError(error)
      return
    }
    const requested = parseOpenComponentArg(argv)
    if (win && !win.isDestroyed()) {
      // 组件快捷方式只开组件窗口,不把主界面顶到前台;
      // 用户打开应用本体(无组件参数)时才唤出主界面(可能正被快捷方式冷启动隐藏着)
      if (!requested) {
        if (win.isMinimized()) win.restore()
        win.show()
        mainWindowHiddenForShortcut = false
      }
      win.focus()
    }
    if (requested) openComponentStandalone(requested)
  })
}

/** 快捷方式冷启动模式下,最后一个组件窗口关闭即退出,不残留隐藏的后台进程 */
function quitIfShortcutOrphaned(): void {
  if (!mainWindowHiddenForShortcut) return
  if (win?.isVisible()) {
    mainWindowHiddenForShortcut = false
    return
  }
  if (BrowserWindow.getAllWindows().some((window) => window.isVisible())) return
  app.quit()
}

app.on('window-all-closed', () => {
  win = null
  if (process.platform !== 'darwin') app.quit()
})

const shutdown = new ShutdownCoordinator({
  串口和网络: shutdownPrimary,
  混合文件导出: () => mixedFileExport.shutdown(),
  录制: () => logRecordingService.stopAll(),
  注入: () => dataInjectionService.stop(),
  固件升级: () => iapUpgradeService.cancelAndWait(),
  终端: () => terminalService.closeAll(),
  回放: () => filePlaybackService.stopAll(),
  文本文件: () => textFileStreamService.closeAll(),
  视频: () => cameraStreamService.stopAll(),
  相机脚本: () => cameraScriptInjector.stop(),
  相机测量: () => {
    disposeCalibration()
    return stopCameraMeasurement()
  },
  窗口: () => {
    for (const id of resizeIntervals.keys()) stopWindowResize(id)
  },
})
app.on('before-quit', (event) => shutdown.beforeQuit(event, () => app.quit()))

app.on('activate', () => {
  const allWindows = BrowserWindow.getAllWindows()
  if (allWindows.length) {
    allWindows[0].focus()
  } else {
    createWindow()
  }
})

// Open card in new window
/**
 * 创建承载单个组件的独立窗口:卡片分离(open-card-window)与桌面快捷方式启动
 * (--open-component)共用。originWebContentsId 用于数据广播溯源,快捷方式冷启动
 * 时主窗口可能尚未创建,允许缺省。
 */
async function openCardWindow(
  cardData: {
    title?: string
    width?: number
    height?: number
    componentName: string
    windowId?: string
    props?: Record<string, unknown>
  },
  originWebContentsId?: number,
): Promise<number> {
  // 组件合成图标缓存存在时直接作为窗口图标（任务栏/Alt+Tab）；
  // 缓存由独立窗口渲染端合成后回写（见 set-component-window-icon）
  const cachedIcon = cardData.windowId ? componentWindowIconPath(cardData.windowId) : undefined
  const cardWindow = new BrowserWindow({
    title: cardData.title || 'Card Content',
    width: cardData.width || 800,
    height: cardData.height || 600,
    frame: false,
    transparent: false,
    backgroundColor: '#ffffff',
    resizable: true,
    ...(cachedIcon && fs.existsSync(cachedIcon) ? { icon: cachedIcon } : {}),
    webPreferences: {
      preload,
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: false,
    },
  })
  configureWebTitleBar(cardWindow)
  if (typeof cardData.windowId === 'string') {
    detachedPanels.set(cardWindow.id, {
      originWebContentsId: originWebContentsId ?? 0,
      windowId: cardData.windowId,
      componentName:
        typeof cardData.componentName === 'string' ? cardData.componentName : undefined,
    })
  }
  cardWindow.on('close', (closeEvent) => {
    // 确认交给渲染进程的应用内弹框(见 CardWindow.vue),结果经 card-window-close-response 回报
    const detachedPanel = detachedPanels.get(cardWindow.id)
    const action = decideCardWindowClose(detachedPanel, terminalService.listSessions().length)
    if (action === 'allow') return
    closeEvent.preventDefault()
    if (action === 'wait' || !detachedPanel) return
    detachedPanel.closeInProgress = true
    if (!cardWindow.webContents.isDestroyed()) {
      cardWindow.webContents.send('card-window-close-request')
    }
  })
  cardWindow.once('closed', () => {
    detachedPanels.delete(cardWindow.id)
    quitIfShortcutOrphaned()
  })

  const params = encodeURIComponent(JSON.stringify(cardData))
  const hash = `card/${params}`

  if (VITE_DEV_SERVER_URL) {
    await cardWindow.loadURL(`${VITE_DEV_SERVER_URL}#${hash}`)
  } else {
    await cardWindow.loadFile(indexHtml, { hash })
  }

  return cardWindow.id
}

ipcMain.handle('open-card-window', async (event, serializedData) => {
  let cardData
  try {
    cardData = JSON.parse(serializedData)
  } catch (error) {
    console.error('Error parsing card data:', error)
    return
  }

  return openCardWindow(cardData, event.sender.id)
})

// ---- 组件独立窗口图标:渲染端合成「组件主体+logo角标」PNG 回传,主进程 setIcon 并缓存 ----

/** 角标 PNG 缓存路径（与快捷方式 ICO 同目录,供下次开窗口/冷启动直接读取） */
function componentWindowIconPath(windowId: string): string {
  return path.join(app.getPath('userData'), 'shortcuts', `${windowId}-badge4.png`)
}

ipcMain.handle('set-component-window-icon', async (event, request: { dataUrl?: string }) => {
  const target = BrowserWindow.fromWebContents(event.sender)
  // 只允许组件独立窗口换自己的图标
  if (!target || !detachedPanels.has(target.id)) return false
  const dataUrl = typeof request?.dataUrl === 'string' ? request.dataUrl : ''
  if (!dataUrl.startsWith('data:image/png;base64,')) return false
  const image = nativeImage.createFromDataURL(dataUrl)
  if (image.isEmpty()) return false
  target.setIcon(image)
  const panel = detachedPanels.get(target.id)
  if (panel) {
    try {
      const cachePath = componentWindowIconPath(panel.windowId)
      await fs.promises.mkdir(path.dirname(cachePath), { recursive: true })
      await fs.promises.writeFile(cachePath, Buffer.from(dataUrl.slice(22), 'base64'))
    } catch {
      /* 缓存失败不影响本次图标设置 */
    }
  }
  return true
})

// ---- 桌面快捷方式:--open-component=<面板id> 直达组件独立窗口 ----

/** 快捷方式冷启动/二次启动时打开目标组件窗口 */
function openComponentStandalone(windowId: string): void {
  void openCardWindow(
    {
      componentName: getPanelById(windowId)!.componentName,
      windowId,
      title: 'Nav-Tools',
      width: 980,
      height: 660,
      props: {},
    },
    win?.webContents?.id,
  )
}

ipcMain.handle(
  'create-desktop-shortcut',
  async (event, request: { windowId: string; name: string; iconDataUrl: string }) => {
    if (!request || typeof request.windowId !== 'string') {
      return { ok: false, error: 'Invalid shortcut request' }
    }
    // 开发模式下 process.execPath 指向 node_modules 里的 electron.exe,
    // 建出来的快捷方式指向开发环境,对用户是坏入口——直接拒绝并提示
    if (!app.isPackaged) {
      return { ok: false, error: '开发模式下无法创建桌面快捷方式，请在安装版中使用' }
    }
    const panel = getPanelById(request.windowId)
    if (!panel) return { ok: false, error: '未知的组件' }

    // 保存位置自选:默认桌面 + 建议文件名,用户可改任意目录
    const suggestedName = sanitizeShortcutName(String(request.name || ''), panel.id)
    const defaultPath = path.join(app.getPath('desktop'), `Nav-Tools ${suggestedName}.lnk`)
    const save = await dialog.showSaveDialog(
      BrowserWindow.fromWebContents(event.sender) ?? win ?? undefined!,
      {
        title: `创建快捷方式 - ${suggestedName}`,
        defaultPath,
        filters: [{ name: '快捷方式', extensions: ['lnk'] }],
      },
    )
    if (save.canceled || !save.filePath) return { ok: false, cancelled: true }

    return createDesktopShortcut(
      {
        windowId: request.windowId,
        name: suggestedName,
        iconDataUrl: String(request.iconDataUrl || ''),
      },
      {
        shortcutPath: save.filePath,
        execPath: process.execPath,
        userDataPath: app.getPath('userData'),
      },
    )
  },
)

ipcMain.on('close-card-window', (event) => {
  BrowserWindow.fromWebContents(event.sender)?.close()
})

// 独立面板只接收所属来源窗口的数据。
ipcMain.on(
  'broadcast-incoming-data',
  (event, data: unknown, observations: unknown, route: unknown) => {
    const message = detachedMessage(data, observations, route)
    if (!message) return
    for (const [windowId, panel] of detachedPanels) {
      if (!acceptsDetachedMessage(panel, event.sender.id, message.rawOnly)) continue
      const target = BrowserWindow.fromId(windowId)
      if (target && !target.isDestroyed()) {
        target.webContents.send('incoming-data', ...message.args)
      }
    }
  },
)

// Open a renderer window for a user-defined application stored in renderer localStorage.
ipcMain.handle('open-application-window', (_, request) => openApplicationWindow(request))

async function openApplicationWindow(request: { id: string; name: string }, launch?: GnssLaunch) {
  if (!request || typeof request.id !== 'string' || typeof request.name !== 'string') return null
  if (!/^[a-zA-Z0-9-]{1,80}$/.test(request.id) || request.name.length > 80) {
    console.error('Invalid application window request')
    return null
  }

  const appWindow = new BrowserWindow({
    title: `Nav-Tools - ${request.name}`,
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    frame: false,
    backgroundColor: '#f3f5f7',
    icon: path.join(VITE_PUBLIC, 'favicon.ico'),
    webPreferences: {
      preload,
      nodeIntegration: false,
      contextIsolation: true,
    },
  })
  configureWebTitleBar(appWindow)

  // Make all links open with the browser, not with the application
  appWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https:')) shell.openExternal(url)
    return { action: 'deny' }
  })

  appWindow.once('closed', quitIfShortcutOrphaned)
  await loadApplication(appWindow, request.id, launch)

  return appWindow.id
}

ipcMain.on('console-to-node', eventsMap['console-to-node'])
ipcMain.handle('open-file-dialog', eventsMap['open-file-dialog'])
ipcMain.handle('search-serial-ports', eventsMap['search-serial-ports'])
ipcMain.handle('open-serial-port', eventsMap['open-serial-port'])
ipcMain.handle('close-serial-port', eventsMap['close-serial-port'])
ipcMain.handle('read-file-event', eventsMap['read-file-event'])
ipcMain.on('serial-data-format', eventsMap['serial-data-format'])
ipcMain.handle('send-data-chunk', eventsMap['send-data-chunk'])
ipcMain.handle('iap-upgrade-start', eventsMap['iap-upgrade-start'])
ipcMain.handle('iap-upgrade-cancel', eventsMap['iap-upgrade-cancel'])
ipcMain.handle('iap-upgrade-snapshot', eventsMap['iap-upgrade-snapshot'])
ipcMain.handle('data-injection-start', eventsMap['data-injection-start'])
ipcMain.handle('data-injection-mountpoints', eventsMap['data-injection-mountpoints'])
ipcMain.handle('data-injection-stop', eventsMap['data-injection-stop'])
ipcMain.handle('data-injection-status', eventsMap['data-injection-status'])
ipcMain.handle('data-injection-clear-target', eventsMap['data-injection-clear-target'])
ipcMain.handle('open-network-connection', eventsMap['open-network-connection'])
ipcMain.handle('close-network-connection', eventsMap['close-network-connection'])
ipcMain.handle('network-connect-cancel', eventsMap['network-connect-cancel'])
ipcMain.handle('serial-connect-cancel', eventsMap['serial-connect-cancel'])
ipcMain.handle('camera-stream-sessions', eventsMap['camera-stream-sessions'])
ipcMain.handle('camera-stream-stop-session', (_event, ownerWindowId) => {
  if (!Number.isInteger(ownerWindowId)) return false
  cameraStreamService.stop(ownerWindowId)
  return true
})
ipcMain.handle('read-file-utf8', eventsMap['read-file-utf8'])
ipcMain.handle('camera-command-send', eventsMap['camera-command-send'])
ipcMain.handle('camera-calibration-read-params', eventsMap['camera-calibration-read-params'])
