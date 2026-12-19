import type { IpcRenderer } from 'electron'
import {
  allowed,
  invokeChannels,
  sendChannels,
  onChannels,
  type BridgeListener,
  type OnChannel,
  type RendererBridge,
} from '../../src/core/platform/RendererChannels'

/** One disposer per subscription. Returning the native IPC event would expose its sender. */
export function createRendererBridge(
  ipc: Pick<IpcRenderer, 'on' | 'off' | 'send' | 'invoke'>,
): RendererBridge {
  const listeners = new Map<OnChannel, Map<BridgeListener, Set<() => void>>>()
  return {
    on(channel, listener) {
      allowed(onChannels, channel)
      if (typeof listener !== 'function') throw new TypeError('IPC 监听器必须为函数')
      const wrapped = (_event: unknown, ...args: unknown[]) => listener(undefined, ...args)
      const byCallback = listeners.get(channel) ?? new Map<BridgeListener, Set<() => void>>()
      const removers = byCallback.get(listener) ?? new Set<() => void>()
      const remove = () => {
        if (!removers.delete(remove)) return
        ipc.off(channel, wrapped)
        if (!removers.size) byCallback.delete(listener)
        if (!byCallback.size) listeners.delete(channel)
      }
      ipc.on(channel, wrapped)
      removers.add(remove)
      byCallback.set(listener, removers)
      listeners.set(channel, byCallback)
      return remove
    },
    off(channel, listener) {
      const removers = listeners.get(allowed(onChannels, channel))?.get(listener)
      if (removers) Array.from(removers).at(-1)?.()
    },
    send(channel, ...args) {
      ipc.send(allowed(sendChannels, channel), ...args)
    },
    invoke(channel, ...args) {
      return ipc.invoke(allowed(invokeChannels, channel), ...args)
    },
  }
}
