import { allowed, invokeChannels, sendChannels, onChannels } from './RendererChannels'
export type IpcListener = (event: unknown, ...args: unknown[]) => void

export interface IpcTransport {
  invoke<T>(channel: string, ...args: unknown[]): Promise<T>
  send(channel: string, ...args: unknown[]): void
  on(channel: string, listener: IpcListener): () => void
}

export function createBrowserIpcTransport(): IpcTransport {
  return {
    invoke<T>(channel: string, ...args: unknown[]) {
      if (!window.ipcRenderer) return Promise.reject(new Error(`IPC is unavailable: ${channel}`))
      return window.ipcRenderer.invoke(allowed(invokeChannels, channel), ...args) as Promise<T>
    },
    send(channel: string, ...args: unknown[]) {
      window.ipcRenderer?.send(allowed(sendChannels, channel), ...args)
    },
    on(channel: string, listener: IpcListener) {
      if (!window.ipcRenderer) return () => undefined
      const ipcListener = listener as (...args: unknown[]) => void
      const name = allowed(onChannels, channel)
      const dispose = window.ipcRenderer.on(name, ipcListener)
      return typeof dispose === 'function'
        ? dispose
        : () => window.ipcRenderer.off(name, ipcListener)
    },
  }
}
