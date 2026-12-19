/// <reference types="vite/client" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<{}, {}, any>
  export default component
}

declare module 'vue-virtual-scroller' {
  import { DefineComponent } from 'vue'

  export const RecycleScroller: DefineComponent<any, any, any>
  export const DynamicScroller: DefineComponent<any, any, any>
  export const DynamicScrollerItem: DefineComponent<any, any, any>

  const plugin: { install: any }
  export default plugin
}

interface Window {
  // expose in the `electron/preload/index.ts`
  electronAPI: {
    getAppVersion: () => Promise<string>
    getOfflineTilesDir: () => Promise<string>
    getPathForFile: (file: File) => string
    getWindowState: () => Promise<{ maximized: boolean; alwaysOnTop: boolean }>
    minimizeWindow: () => Promise<void>
    toggleMaximizeWindow: () => Promise<boolean>
    toggleAlwaysOnTop: () => Promise<boolean>
    restoreDetachedPanel: () => Promise<boolean>
    closeWindow: () => Promise<void>
    startWindowResize: (
      edge: import('./core/window/WindowService').WindowResizeEdge,
    ) => Promise<void>
    stopWindowResize: () => Promise<void>
    startCameraStream: (url: string) => Promise<{ ok: boolean; message?: string }>
    stopCameraStream: () => Promise<void>
    stopCameraStreamSession?: (ownerWindowId: number) => Promise<boolean>
    sendCameraCommand: (request: {
      subCommand: string
      content: string
      contentFormat: 'text' | 'hex'
    }) => Promise<{
      packetHex: string
      subCommandHex: string
      contentHex: string
      contentBytes: number
      dataLength: number
    }>
    cameraCalibrationSnapshot: () => Promise<
      import('./core/camera/CameraCalibrationTypes').CameraCalibrationSnapshot
    >
    cameraCalibrationAccess: () => Promise<{
      host?: string
      port?: number
      username?: string
      hasPassword: boolean
    }>
    cameraCalibrationReadParams: () => Promise<
      import('./core/camera/CameraParamReadback').CameraParamSnapshot
    >
    cameraCalibrationObserve: (request: {
      host: string
      port: number
      username: string
      password?: string
    }) => Promise<import('./core/camera/CameraCalibrationTypes').CameraCalibrationSnapshot>
    cameraCalibrationStart: (
      config: import('./core/camera/CameraCalibrationTypes').CameraCalibrationConfig,
    ) => Promise<import('./core/camera/CameraCalibrationTypes').CameraCalibrationStartResult>
    cameraCalibrationStop: () => Promise<
      import('./core/camera/CameraCalibrationTypes').CameraCalibrationSnapshot
    >
    cameraCalibrationRestore: () => Promise<
      import('./core/camera/CameraCalibrationTypes').CameraCalibrationSnapshot
    >
    cameraCalibrationClose: () => Promise<
      import('./core/camera/CameraCalibrationTypes').CameraCalibrationSnapshot
    >
    cameraScriptRun: (request: {
      host: string
      port: number
      username: string
      password?: string
      localPaths: string[]
      timeoutS: number
    }) => Promise<{ ok: boolean }>
    cameraScriptStop: () => Promise<void>
    openFileDialog: (request?: {
      scope?: string
      filters?: { name: string; extensions: string[] }[]
      multi?: boolean
    }) => Promise<string[] | null>
    checkForUpdates: () => Promise<void>
    downloadUpdate: () => Promise<void>
    quitAndInstall: () => Promise<void>
    setUpdaterPrefs: (prefs: import('./core/update/UpdaterService').UpdaterPrefs) => void
    saveMixedFile: (request: {
      file: string
      kind: 'nmea' | 'rtcm3'
      size: number
      lastModified: number
      expectedBytes: number
    }) => Promise<{ path: string; bytes: number } | undefined>
    cancelMixedFile: () => void
    binaryFileInfo: (path: string) => Promise<{ size: number; lastModified: number }>
    binaryFileRead: (
      path: string,
      offset: number,
      length: number,
      lastModified: number,
    ) => Promise<ArrayBuffer>
    lidarMcapListFamily: (path: string) => Promise<string[]>
    gnssSppFileInfo: (
      path: string,
    ) => Promise<{ size: number; lastModified: number; tag?: ArrayBuffer }>
    gnssSppFileRead: (path: string, offset: number, length: number) => Promise<ArrayBuffer>
    dataFormatReadHead: (path: string) => Promise<ArrayBuffer>
    rtkPostRun: (
      request: import('./core/gnsslib/RtkPost').RtkPostRunRequest,
    ) => Promise<import('./core/gnsslib/RtkPost').RtkPostRunResult>
    rtkPostCancel: (runId: string) => Promise<boolean>
    rtkPostReadConfig: (path: string) => Promise<string>
    rtkPostSaveConfig: (
      request: import('./core/gnsslib/RtkPost').RtkPostSaveConfigRequest,
    ) => Promise<string | null>
    rtkPostObservationSpans: (request: {
      roverPath: string
      basePath?: string
    }) => Promise<import('./core/gnsslib/RtkPost').RtkPostObservationSpans>
    rtkPostCancelObservationRead: () => Promise<void>
    gnssSolverStatus: () => Promise<{ mode: 'post' | 'realtime'; runId: string } | null>
    rtkPostChooseOutput: (request: {
      defaultPath?: string
      outputFormat?: string
    }) => Promise<string | null>
    rtkNaviStart: (
      request: import('./core/gnsslib/RtkNavi').RtkNaviStartRequest,
    ) => Promise<import('./core/gnsslib/RtkNavi').RtkNaviStatus>
    rtkNaviStop: (runId: string) => Promise<import('./core/gnsslib/RtkNavi').RtkNaviStatus>
    rtkNaviStatus: () => Promise<import('./core/gnsslib/RtkNavi').RtkNaviStatus>
    rtkNaviChooseOutput: (
      defaultPath?: string,
      format?: import('./core/gnsslib/StarRtkOgConfig').StarRtkSolutionFormat,
    ) => Promise<string | null>
    takeGnssLaunch?: () => Promise<import('./core/handoff/AppHandoff').GnssLaunch | undefined>
    appHandoffCreateSolutionSnapshot?: (
      request: import('./core/handoff/AppHandoff').AppHandoffSnapshotRequest,
    ) => Promise<import('./core/handoff/AppHandoff').AppHandoffSnapshotResult>
    appHandoffRegisterArtifact?: (
      artifact: import('./core/handoff/AppHandoff').AppHandoffArtifact,
    ) => Promise<import('./core/handoff/AppHandoff').AppHandoffArtifact>
    appHandoffCreateRinexArtifact?: (
      request: import('./core/handoff/AppHandoff').AppHandoffRinexWriteRequest,
    ) => Promise<import('./core/handoff/AppHandoff').AppHandoffArtifact>
  }
  readonly navIpc?: import('./core/platform/RendererChannels').NativeBridge
  readonly ipcRenderer: import('./core/platform/RendererChannels').RendererBridge
}
