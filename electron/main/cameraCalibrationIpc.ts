import { ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron'
import type {
  CameraCalibrationConfig,
  CameraCalibrationStartResult,
} from '../../src/core/camera/CameraCalibrationTypes'
import {
  CalibrationTargetCountError,
  type CameraCalibrationService,
} from './services/CameraCalibrationService'
import type { CameraMeasurementAccessStore } from './services/CameraMeasurementAccessStore'
import type { CameraMeasurementAccess } from './services/CameraSshMeasurementChannel'

function requireText(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`请填写${field}`)
  return value.trim()
}

function resolveCameraAccess(
  request: unknown,
  accessStore: CameraMeasurementAccessStore,
): CameraMeasurementAccess {
  if (!request || typeof request !== 'object') throw new Error('请填写测量通道 SSH 配置')
  const request_ = request as Record<string, unknown>
  const stored = accessStore.load()
  const access = {
    host: requireText(request_.host ?? stored.host, '相机地址'),
    port: Number(request_.port ?? stored.port ?? 22),
    username: requireText(request_.username ?? stored.username, 'SSH 用户名'),
    password: typeof request_.password === 'string' ? request_.password : '',
  }
  if (!Number.isInteger(access.port) || access.port < 1 || access.port > 65535)
    throw new Error('SSH 端口无效')
  return accessStore.resolve(access)
}

export function registerCameraCalibrationIpc(
  service: CameraCalibrationService,
  accessStore: CameraMeasurementAccessStore,
  requireControlOwner: (event: IpcMainInvokeEvent) => unknown,
): () => void {
  let owner: WebContents | undefined
  let revision = 0
  const onNavigation = ({
    isMainFrame,
    isSameDocument,
  }: {
    isMainFrame: boolean
    isSameDocument: boolean
  }) => {
    if (isMainFrame && !isSameDocument) release()
  }
  const checkOwner = (sender: WebContents) => {
    if (owner && owner !== sender) throw new Error('请在启动观测的窗口操作')
  }
  service.configure((state) => {
    if (owner && !owner.isDestroyed()) owner.send('camera-calibration-state', state)
  })
  ipcMain.handle('camera-calibration-snapshot', (event) =>
    owner && event.sender !== owner ? null : service.snapshot(),
  )
  ipcMain.handle('camera-calibration-access', () => accessStore.load())
  function release() {
    const sender = detach()
    if (sender) service.close(sender.id, true)
  }
  function detach() {
    const sender = owner
    if (!sender) return
    owner = undefined
    revision++
    sender.removeListener('did-start-navigation', onNavigation)
    sender.removeListener('destroyed', release)
    sender.removeListener('render-process-gone', release)
    return sender
  }
  for (const action of ['observe', 'reconnect'] as const) {
    ipcMain.handle('camera-calibration-' + action, async (event, request: unknown) => {
      const sender = event.sender
      checkOwner(sender)
      requireControlOwner(event)
      const access = resolveCameraAccess(request, accessStore)
      const previous = service.snapshot()
      const reuse =
        action === 'observe' &&
        previous.observing &&
        (previous.ssh?.state === 'streaming' || previous.ssh?.state === 'connecting')
      if (
        reuse &&
        (previous.ssh?.host !== access.host ||
          previous.ssh.port !== access.port ||
          previous.ssh.username !== access.username)
      ) {
        throw new Error('测量通道已连接到其他地址或用户，请明确重连')
      }
      if (!owner) {
        owner = sender
        sender.on('did-start-navigation', onNavigation)
        sender.once('destroyed', release)
        sender.once('render-process-gone', release)
      }
      // Joining an existing observation does not authenticate the newly submitted password.
      const attempt = reuse ? revision : ++revision
      try {
        const state = await service[action](sender.id, access)
        if (attempt !== revision || owner !== sender || sender.isDestroyed())
          throw new Error('测量连接已改变')
        if (
          !reuse &&
          state.ssh?.state === 'streaming' &&
          state.ssh.host === access.host &&
          state.ssh.port === access.port &&
          state.ssh.username === access.username
        ) {
          const hasPassword = accessStore.save(access)
          return { ...state, hasPassword }
        }
        if (!state.observing) detach()
        return state
      } catch (error) {
        if (attempt === revision && owner === sender && !service.snapshot().observing) detach()
        throw error
      }
    })
  }
  ipcMain.handle(
    'camera-calibration-start',
    async (event, config: CameraCalibrationConfig): Promise<CameraCalibrationStartResult> => {
      checkOwner(event.sender)
      requireControlOwner(event)
      if (!config || typeof config !== 'object') throw new Error('标定配置无效')
      try {
        return await service.start(event.sender.id, config)
      } catch (error) {
        if (error instanceof CalibrationTargetCountError) {
          return { issue: 'target-count', inRange: error.inRange, expected: error.expected }
        }
        throw error
      }
    },
  )
  ipcMain.handle('camera-calibration-stop', (event) => {
    checkOwner(event.sender)
    return service.stop()
  })
  ipcMain.handle('camera-calibration-close', (event) => {
    checkOwner(event.sender)
    const state = service.close(event.sender.id)
    if (!state.observing) detach()
    return state
  })
  ipcMain.handle('camera-calibration-restore', (event) => {
    checkOwner(event.sender)
    requireControlOwner(event)
    return service.restore(event.sender.id)
  })
  const timer = setInterval(() => service.tick(), 250)
  timer.unref()
  return () => {
    clearInterval(timer)
    release()
  }
}
