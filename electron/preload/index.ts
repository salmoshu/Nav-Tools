import { createRendererBridge } from './RendererBridge'
import { ipcRenderer, contextBridge, webUtils } from 'electron'
import type { CameraStreamConnection } from '../../src/core/camera/CameraStreamProtocol'

// Only the port crosses the isolated-world boundary. Video bytes never go
// through Vue or the per-message contextBridge callback wrappers.
ipcRenderer.on('camera-stream-port', (event, connection: CameraStreamConnection) => {
  window.postMessage({ type: 'camera-stream-port', ...connection }, '*', event.ports)
})

// --------- Expose some API to the Renderer process ---------
contextBridge.exposeInMainWorld('electronAPI', {
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  getOfflineTilesDir: () => ipcRenderer.invoke('get-offline-tiles-dir'),
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  getWindowState: () => ipcRenderer.invoke('window-get-state'),
  minimizeWindow: () => ipcRenderer.invoke('window-minimize'),
  toggleMaximizeWindow: () => ipcRenderer.invoke('window-toggle-maximize'),
  toggleAlwaysOnTop: () => ipcRenderer.invoke('window-toggle-always-on-top'),
  restoreDetachedPanel: () => ipcRenderer.invoke('window-restore-detached-panel'),
  closeWindow: () => ipcRenderer.invoke('window-close'),
  startWindowResize: (edge: string) => ipcRenderer.invoke('window-resize-start', edge),
  stopWindowResize: () => ipcRenderer.invoke('window-resize-stop'),
  startCameraStream: (url: string) => ipcRenderer.invoke('camera-stream-start', url),
  stopCameraStream: () => ipcRenderer.invoke('camera-stream-stop'),
  stopCameraStreamSession: (ownerWindowId: number) =>
    ipcRenderer.invoke('camera-stream-stop-session', ownerWindowId),
  sendCameraCommand: (request: {
    subCommand: string
    content: string
    contentFormat: 'text' | 'hex'
  }) => ipcRenderer.invoke('camera-command-send', request),
  cameraCalibrationSnapshot: () => ipcRenderer.invoke('camera-calibration-snapshot'),
  cameraCalibrationAccess: () => ipcRenderer.invoke('camera-calibration-access'),
  cameraCalibrationReadParams: () => ipcRenderer.invoke('camera-calibration-read-params'),
  cameraCalibrationObserve: (request: {
    host: string
    port: number
    username: string
    password?: string
  }) => ipcRenderer.invoke('camera-calibration-observe', request),
  cameraCalibrationStart: (config: unknown) =>
    ipcRenderer.invoke('camera-calibration-start', config),
  cameraCalibrationStop: () => ipcRenderer.invoke('camera-calibration-stop'),
  cameraCalibrationRestore: () => ipcRenderer.invoke('camera-calibration-restore'),
  cameraCalibrationClose: () => ipcRenderer.invoke('camera-calibration-close'),
  cameraScriptRun: (request: {
    host: string
    port: number
    username: string
    password?: string
    localPaths: string[]
    timeoutS: number
  }) => ipcRenderer.invoke('camera-script-run', request),
  cameraScriptStop: () => ipcRenderer.invoke('camera-script-stop'),
  openFileDialog: (request?: {
    scope?: string
    filters?: { name: string; extensions: string[] }[]
    multi?: boolean
  }) => ipcRenderer.invoke('open-file-dialog', request),
  checkForUpdates: () => ipcRenderer.invoke('update-check'),
  downloadUpdate: () => ipcRenderer.invoke('update-download'),
  quitAndInstall: () => ipcRenderer.invoke('update-quit-and-install'),
  setUpdaterPrefs: (prefs: {
    autoCheck: boolean
    autoDownload: boolean
    ignoredVersion?: string
  }) => ipcRenderer.send('update-set-prefs', prefs),
  saveMixedFile: (request: import('../main/services/MixedFileExport').MixedExportRequest) =>
    ipcRenderer.invoke('mixed-export-save', request),
  cancelMixedFile: () => ipcRenderer.send('mixed-export-cancel'),
  binaryFileInfo: (path: string) => ipcRenderer.invoke('binary-file-info', path),
  binaryFileRead: (path: string, offset: number, length: number, lastModified: number) =>
    ipcRenderer.invoke('binary-file-read', path, offset, length, lastModified),
  lidarMcapListFamily: (path: string) =>
    ipcRenderer.invoke('lidar-mcap-list-family', path) as Promise<string[]>,
  gnssSppFileInfo: (path: string) => ipcRenderer.invoke('gnss-spp-file-info', path),
  gnssSppFileRead: (path: string, offset: number, length: number) =>
    ipcRenderer.invoke('gnss-spp-file-read', path, offset, length),
  dataFormatReadHead: (path: string) => ipcRenderer.invoke('data-format-read-head', path),
  rtkPostRun: (request: import('../../src/core/gnsslib/RtkPost').RtkPostRunRequest) =>
    ipcRenderer.invoke('rtkpost-run', request),
  rtkPostCancel: (runId: string) => ipcRenderer.invoke('rtkpost-cancel', runId),
  rtkPostReadConfig: (path: string) =>
    ipcRenderer.invoke('rtkpost-read-config', path) as Promise<string>,
  rtkPostSaveConfig: (request: import('../../src/core/gnsslib/RtkPost').RtkPostSaveConfigRequest) =>
    ipcRenderer.invoke('rtkpost-save-config', request) as Promise<string | null>,
  rtkPostObservationSpans: (request: { roverPath: string; basePath?: string }) =>
    ipcRenderer.invoke('rtkpost-observation-spans', request),
  rtkPostCancelObservationRead: () => ipcRenderer.invoke('rtkpost-cancel-observation-read'),
  gnssSolverStatus: () => ipcRenderer.invoke('gnss-solver-status'),
  rtkPostChooseOutput: (request: { defaultPath?: string; outputFormat?: string }) =>
    ipcRenderer.invoke('rtkpost-choose-output', request),
  rtkNaviStart: (request: import('../../src/core/gnsslib/RtkNavi').RtkNaviStartRequest) =>
    ipcRenderer.invoke('rtknavi-start', request),
  rtkNaviStop: (runId: string) => ipcRenderer.invoke('rtknavi-stop', runId),
  rtkNaviStatus: () => ipcRenderer.invoke('rtknavi-status'),
  rtkNaviChooseOutput: (
    defaultPath?: string,
    format?: import('../../src/core/gnsslib/StarRtkOgConfig').StarRtkSolutionFormat,
  ) => ipcRenderer.invoke('rtknavi-choose-output', defaultPath, format),
  takeGnssLaunch: () => ipcRenderer.invoke('take-gnss-launch'),
  appHandoffCreateSolutionSnapshot: (
    request: import('../../src/core/handoff/AppHandoff').AppHandoffSnapshotRequest,
  ) =>
    ipcRenderer.invoke('app-handoff-create-solution-snapshot', request) as Promise<
      import('../../src/core/handoff/AppHandoff').AppHandoffSnapshotResult
    >,
  appHandoffRegisterArtifact: (
    artifact: import('../../src/core/handoff/AppHandoff').AppHandoffArtifact,
  ) =>
    ipcRenderer.invoke('app-handoff-register-artifact', artifact) as Promise<
      import('../../src/core/handoff/AppHandoff').AppHandoffArtifact
    >,
  appHandoffCreateRinexArtifact: (
    request: import('../../src/core/handoff/AppHandoff').AppHandoffRinexWriteRequest,
  ) =>
    ipcRenderer.invoke('app-handoff-create-rinex-artifact', request) as Promise<
      import('../../src/core/handoff/AppHandoff').AppHandoffArtifact
    >,
})
contextBridge.exposeInMainWorld('ipcRenderer', createRendererBridge(ipcRenderer))

// --------- Preload scripts loading ---------
function domReady(condition: string[] = ['complete', 'interactive']) {
  return new Promise((resolve) => {
    if (condition.includes(document.readyState)) {
      resolve(true)
    } else {
      const ready = () => {
        if (!condition.includes(document.readyState)) return
        document.removeEventListener('readystatechange', ready)
        resolve(true)
      }
      document.addEventListener('readystatechange', ready)
    }
  })
}

const safeDOM = {
  append(parent: HTMLElement, child: HTMLElement) {
    if (!Array.from(parent.children).find((e) => e === child)) {
      return parent.appendChild(child)
    }
  },
  remove(parent: HTMLElement, child: HTMLElement) {
    if (Array.from(parent.children).find((e) => e === child)) {
      return parent.removeChild(child)
    }
  },
}

/**
 * https://tobiasahlin.com/spinkit
 * https://connoratherton.com/loaders
 * https://projects.lukehaas.me/css-loaders
 * https://matejkustec.github.io/SpinThatShit
 */
function useLoading() {
  const className = `loaders-css__square-spin`
  const styleContent = `
@keyframes square-spin {
  25% { transform: perspective(100px) rotateX(180deg) rotateY(0); }
  50% { transform: perspective(100px) rotateX(180deg) rotateY(180deg); }
  75% { transform: perspective(100px) rotateX(0) rotateY(180deg); }
  100% { transform: perspective(100px) rotateX(0) rotateY(0); }
}
.${className} > div {
  animation-fill-mode: both;
  width: 50px;
  height: 50px;
  background: #fff;
  animation: square-spin 3s 0s cubic-bezier(0.09, 0.57, 0.49, 0.9) infinite;
}
.app-loading-wrap {
  position: fixed;
  top: 0;
  left: 0;
  width: 100vw;
  height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #282c34;
  z-index: 9;
}
    `
  const oStyle = document.createElement('style')
  const oDiv = document.createElement('div')

  oStyle.id = 'app-loading-style'
  oStyle.innerHTML = styleContent
  oDiv.className = 'app-loading-wrap'
  oDiv.innerHTML = `<div class="${className}"><div></div></div>`

  return {
    appendLoading() {
      safeDOM.append(document.head, oStyle)
      safeDOM.append(document.body, oDiv)
    },
    removeLoading() {
      safeDOM.remove(document.head, oStyle)
      safeDOM.remove(document.body, oDiv)
    },
  }
}

// ----------------------------------------------------------------------

const { appendLoading, removeLoading } = useLoading()
domReady().then(appendLoading)

window.onmessage = (ev) => {
  ev.data.payload === 'removeLoading' && removeLoading()
}

setTimeout(removeLoading, 4999)
