import { ConnectionInbox, requireConnectionId } from '../device/ConnectionInbox'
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
  readonly inbox = new ConnectionInbox()
  private opening?: string
  private connectionId?: number
  private endpoint?: NetworkConnectionOptions

  public constructor(private readonly ipc: IpcTransport) {}

  public async open(options: NetworkConnectionOptions, format = 'ascii'): Promise<number> {
    const token = crypto.randomUUID()
    this.opening = token
    this.inbox.begin()
    try {
      const result = await this.ipc.invoke('open-network-connection', options, format, token)
      const id = requireConnectionId(result)
      if (this.opening !== token) {
        await this.ipc.invoke('close-network-connection', id)
        throw new Error('连接已取消')
      }
      this.connectionId = id
      this.endpoint = { ...options, host: options.host.trim() }
      return id
    } catch (error) {
      if (this.opening === token) this.inbox.reset()
      throw error
    } finally {
      if (this.opening === token) this.opening = undefined
    }
  }

  public async close(): Promise<void> {
    const id = this.connectionId
    await this.ipc.invoke<void>('close-network-connection', id)
    if (this.connectionId === id) {
      this.connectionId = undefined
      this.inbox.reset()
    }
  }

  /** 终止正在进行的连接尝试(连接中点击开关的语义) */
  public cancelPending(): Promise<void> {
    const token = this.opening
    if (!token) return Promise.resolve()
    this.opening = undefined
    this.inbox.reset()
    return this.ipc.invoke<void>('network-connect-cancel', token)
  }

  public onData(listener: (data: string) => void): () => void {
    return this.ipc.on('network-data-to-renderer', (_event, data, id) =>
      this.inbox.receive(id, 2 * String(data).length, () => listener(String(data))),
    )
  }

  public onDisconnected(listener: (event: NetworkDisconnectEvent) => void): () => void {
    return this.ipc.on('network-disconnected', (_event, payload) => {
      if (!isNetworkDisconnectEvent(payload)) return
      this.inbox.receive(payload.connectionId, 0, () => {
        if (
          !this.endpoint ||
          payload.protocol !== this.endpoint.protocol ||
          payload.host !== this.endpoint.host ||
          payload.port !== this.endpoint.port
        )
          return
        this.endpoint = undefined
        this.connectionId = undefined
        this.inbox.reset()
        listener(payload)
      })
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
