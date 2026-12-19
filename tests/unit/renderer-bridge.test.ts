import { it, expect, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import type { IpcRenderer } from 'electron'
import { createRendererBridge } from '../../electron/preload/RendererBridge'

it('balances duplicate callbacks, makes unsubscribe idempotent and hides the sender', () => {
  const ipc = new EventEmitter()
  const bridge = createRendererBridge(ipc as unknown as IpcRenderer)
  const callback = vi.fn()
  const channel = 'serial-disconnected'
  const first = bridge.on(channel, callback)
  bridge.on(channel, callback)
  ipc.emit(channel, { sender: ipc }, 'COM1')
  expect(callback).toHaveBeenCalledTimes(2)
  expect(callback).toHaveBeenCalledWith(undefined, 'COM1')
  first()
  first()
  expect(ipc.listenerCount(channel)).toBe(1)
  bridge.off(channel, callback)
  expect(ipc.listenerCount(channel)).toBe(0)
  bridge.on(channel, callback)
  bridge.on(channel, callback)
  bridge.off(channel, callback)
  bridge.off(channel, callback)
  expect(ipc.listenerCount(channel)).toBe(0)
})
it('validates direction at runtime and exposes no generic privileged channels', () => {
  const ipc = Object.assign(new EventEmitter(), { send: vi.fn(), invoke: vi.fn() })
  const bridge = createRendererBridge(ipc as unknown as IpcRenderer)
  expect(() => bridge.send('open-serial-port' as never)).toThrow()
  expect(() => bridge.on('open-serial-port' as never, () => {})).toThrow()
  expect(() => bridge.invoke('camera-calibration-password' as never)).toThrow()
  expect(() => bridge.invoke('unknown-channel' as never)).toThrow()
  expect(ipc.invoke).not.toHaveBeenCalled()
  expect(ipc.send).not.toHaveBeenCalled()
})
