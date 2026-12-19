import type { IpcRenderer } from 'electron'
import {
  allowed,
  invokeChannels,
  sendChannels,
  onChannels,
  type NativeBridge,
} from '../../src/core/platform/RendererChannels'

/** One disposer per subscription. Returning the native IPC event would expose its sender. */
export function createRendererBridge(
  ipc: Pick<IpcRenderer, 'on' | 'off' | 'send' | 'invoke'>,
): NativeBridge {
  return {
    on(channel, listener) {
      allowed(onChannels, channel)
      if (typeof listener !== 'function') throw new TypeError('IPC 监听器必须为函数')
      const wrapped = (_event: unknown, ...args: unknown[]) => listener(undefined, ...args)
      ipc.on(channel, wrapped)
      let active = true
      return () => {
        if (!active) return
        active = false
        ipc.off(channel, wrapped)
      }
    },
    send(channel, ...args) {
      ipc.send(allowed(sendChannels, channel), ...args)
    },
    invoke(channel, ...args) {
      return ipc.invoke(allowed(invokeChannels, channel), ...args)
    },
  }
}
