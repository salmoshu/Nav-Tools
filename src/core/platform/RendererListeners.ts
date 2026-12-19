import {
  allowed,
  onChannels,
  type BridgeListener,
  type NativeBridge,
  type OnChannel,
  type RendererBridge,
} from './RendererChannels'

/**
 * Track the original function in the page's realm. Electron can supply a new
 * proxy for each call across contextBridge, even for the same JS callback.
 * Only the individual unsubscribe function crosses back to the preload.
 */
export function bindRendererListeners(native: NativeBridge): RendererBridge {
  const listeners = new Map<OnChannel, Map<BridgeListener, Set<() => void>>>()
  return {
    on(channel, listener) {
      const dispose = native.on(channel, listener)
      const byCallback = listeners.get(channel) ?? new Map<BridgeListener, Set<() => void>>()
      const removers = byCallback.get(listener) ?? new Set<() => void>()
      const remove = () => {
        if (!removers.delete(remove)) return
        if (!removers.size) byCallback.delete(listener)
        if (!byCallback.size) listeners.delete(channel)
        dispose()
      }
      removers.add(remove)
      byCallback.set(listener, removers)
      listeners.set(channel, byCallback)
      return remove
    },
    off(channel, listener) {
      const removers = listeners.get(allowed(onChannels, channel))?.get(listener)
      if (removers) Array.from(removers).at(-1)?.()
    },
    send: native.send,
    invoke: native.invoke,
  }
}
