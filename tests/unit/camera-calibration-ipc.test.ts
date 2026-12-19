// @vitest-environment node
import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { registerCameraCalibrationIpc } from '../../electron/main/cameraCalibrationIpc'
import {
  CameraCalibrationService,
  type CameraCalibrationHost,
} from '../../electron/main/services/CameraCalibrationService'
import type { CameraMeasurementAccessStore } from '../../electron/main/services/CameraMeasurementAccessStore'

const handlers = vi.hoisted(() => new Map<string, (event: unknown, arg?: unknown) => unknown>())
vi.mock('electron', () => ({
  ipcMain: {
    handle: (key: string, fn: (event: unknown, arg?: unknown) => unknown) => handlers.set(key, fn),
  },
}))

const access = { host: 'camera.invalid', port: 22, username: 'operator', password: 'sample' }
function windowEvent(id: number) {
  return {
    sender: Object.assign(new EventEmitter(), { id, isDestroyed: () => false, send: vi.fn() }),
  }
}

function setup(wait = async () => undefined as void) {
  const host = {
    tcpTarget: () => ({ host: access.host, port: 8080 }),
    now: () => 0,
    startMeasurement: async () => {
      service.measurementState('streaming', '模拟观测')
    },
    stopMeasurement: async () => ({ straceCleared: true, tracerPidZero: true }),
    wait,
  }
  const service = new CameraCalibrationService(host as unknown as CameraCalibrationHost)
  const store = {
    load: () => ({}),
    resolve: (request: typeof access) => request,
    save: vi.fn(() => true),
  }
  const bind = vi.fn()
  const dispose = registerCameraCalibrationIpc(
    service,
    store as unknown as CameraMeasurementAccessStore,
    bind,
  )
  const invoke = (key: string, event: ReturnType<typeof windowEvent>, arg: unknown = access) =>
    handlers.get('camera-calibration-' + key)!(event, arg)
  return { invoke, dispose, store, bind, service }
}
describe('相机观测生命周期', () => {
  it('窗口重载释放独占观测，子框架和页内跳转保持原会话', async () => {
    const { invoke, dispose, store, bind } = setup()
    const a = windowEvent(1)
    const b = windowEvent(2)
    try {
      await invoke('observe', a)
      expect(store.save).toHaveBeenCalledTimes(1)
      a.sender.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false })
      a.sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
      await expect(invoke('start', b, {})).rejects.toThrow('启动观测')
      await expect(invoke('observe', b)).rejects.toThrow('启动观测')
      expect(bind).toHaveBeenCalledTimes(1)
      await invoke('observe', a, { ...access, password: 'not-authenticated' })
      expect(store.save).toHaveBeenCalledTimes(1)
      await expect(invoke('observe', a, { ...access, host: 'other.invalid' })).rejects.toThrow(
        '重连',
      )
      a.sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
      expect(a.sender.listenerCount('destroyed')).toBe(0)
      await invoke('observe', b)
      expect(store.save).toHaveBeenCalledTimes(2)
      expect(invoke('snapshot', a)).toBeNull()
      expect(invoke('snapshot', b)).toMatchObject({ observing: true })
    } finally {
      dispose()
    }
    expect(b.sender.listenerCount('did-start-navigation')).toBe(0)
  })
  it('渲染进程崩溃后迟到的观测回调不保存认证信息', async () => {
    let resume!: () => void
    const { invoke, dispose, store, service } = setup(
      () =>
        new Promise<void>((resolve) => {
          resume = resolve
        }),
    )
    const a = windowEvent(1)
    try {
      const pending = expect(invoke('observe', a)).rejects.toThrow('已改变')
      await vi.waitFor(() => expect(typeof resume).toBe('function'))
      a.sender.emit('render-process-gone')
      resume()
      await pending
      expect(store.save).not.toHaveBeenCalled()
      await vi.waitFor(() => expect(service.snapshot().observing).toBe(false))
    } finally {
      dispose()
    }
  })
})
