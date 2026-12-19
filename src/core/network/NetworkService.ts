import type { IpcTransport } from '../platform/IpcTransport'
import { t } from '@/i18n'

export type NetworkProtocol = 'tcp' | 'udp'

export interface NetworkConnectionOptions {
  protocol: NetworkProtocol
  host: string
  port: number
}

export interface NetworkDisconnectEvent extends NetworkConnectionOptions {
  reason?: string
  connectionId?: number
}

export function validateNetworkOptions(options: NetworkConnectionOptions): string | undefined {
  if (options.protocol !== 'tcp' && options.protocol !== 'udp')
    return t('core.network.protocolRequired')
  if (!options.host.trim()) {
    return options.protocol === 'tcp'
      ? t('core.network.remoteHostRequired')
      : t('core.network.listenHostRequired')
  }
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65_535) {
    return t('core.network.portRange')
  }
  return undefined
}

export class NetworkService {
  private connectionId?: number

  public constructor(private readonly ipc: IpcTransport) {}

  public async open(options: NetworkConnectionOptions, format = 'ascii'): Promise<number> {
    const result = await this.ipc.invoke<{connectionId:number}>('open-network-connection', options, format)
    this.connectionId = result?.connectionId
    return this.connectionId
  }

  public async close(): Promise<void> {
    const id = this.connectionId
    await this.ipc.invoke<void>('close-network-connection', id)
    if (this.connectionId === id) this.connectionId = undefined
  }

  /** 终止正在进行的连接尝试(连接中点击开关的语义) */
  public cancelPending(): Promise<void> {
    return this.ipc.invoke<void>('network-connect-cancel')
  }

  public onData(listener: (data: string) => void): () => void {
    return this.ipc.on('network-data-to-renderer', (_event, data) => listener(String(data)))
  }

  public onDisconnected(listener: (event: NetworkDisconnectEvent) => void): () => void {
    return this.ipc.on('network-disconnected', (_event, payload) => {
      if (!isNetworkDisconnectEvent(payload) || (payload.connectionId !== undefined && payload.connectionId !== this.connectionId)) return
      this.connectionId = undefined
      listener(payload)
    })
  }
}

function isNetworkDisconnectEvent(value: unknown): value is NetworkDisconnectEvent {
  if (!value || typeof value !== 'object') return false
  const event = value as NetworkDisconnectEvent
  return (
    (event.protocol === 'tcp' || event.protocol === 'udp') &&
    typeof event.host === 'string' &&
    typeof event.port === 'number'
  )
}
