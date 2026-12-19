import type { IpcTransport } from '../platform/IpcTransport'

export type SerialDataFormat = 'ascii' | 'hex'
export type SerialParity = 'none' | 'even' | 'odd'
export type SerialDataBits = 5 | 6 | 7 | 8
export type SerialStopBits = 1 | 1.5 | 2

export interface SerialPortOptions {
  path: string
  baudRate: number
  dataBits: SerialDataBits
  stopBits: SerialStopBits
  parity: SerialParity
  rts?: boolean
  dtr?: boolean
}

export interface SerialPortEntry {
  path: string
  label: string
}

export interface SerialDisconnectEvent {
  path: string
  connectionId?: number
}

export function extractSerialPortPath(label: string): string {
  // Only older persisted settings store a Windows friendly name instead of a path.
  const path = label.trim()
  if (path.startsWith('/') || path.startsWith('\\\\')) return path
  return path.match(/\b(COM\d+)\b(?=->|$|\))/i)?.[1] ?? ''
}

export class SerialService {
  private connectionId?: number

  public constructor(private readonly ipc: IpcTransport) {}

  public async listPorts(): Promise<SerialPortEntry[]> {
    const ports = await this.ipc.invoke<Array<SerialPortEntry | string>>('search-serial-ports')
    return (ports ?? []).map((port) => typeof port === 'string'
      ? { path: extractSerialPortPath(port) || port, label: port }
      : port)
  }

  public async open(options: SerialPortOptions, format = 'ascii'): Promise<number> {
    const result = await this.ipc.invoke<{connectionId: number}>('open-serial-port', options, format)
    this.connectionId = result.connectionId
    return this.connectionId
  }

  public async close(options: SerialPortOptions): Promise<void> {
    const id = this.connectionId
    await this.ipc.invoke<void>('close-serial-port', options, id)
    if (this.connectionId === id) this.connectionId = undefined
  }

  public onData(listener: (data: string) => void): () => void {
    return this.ipc.on('serial-data-to-renderer', (_event, data) => listener(String(data)))
  }

  public onDisconnected(listener: (event: SerialDisconnectEvent) => void): () => void {
    return this.ipc.on('serial-disconnected', (_event, payload) => {
      if (!isSerialDisconnectEvent(payload) || (payload.connectionId !== undefined && payload.connectionId !== this.connectionId)) return
      this.connectionId = undefined
      listener(payload)
    })
  }
}

function isSerialDisconnectEvent(value: unknown): value is SerialDisconnectEvent {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as SerialDisconnectEvent).path === 'string'
  )
}
