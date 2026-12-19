import { SerialPort } from 'serialport'

export type SerialDataFormat = 'ascii' | 'hex'

export interface SerialPortOptions {
  path: string
  baudRate: number
  dataBits: 5 | 6 | 7 | 8
  stopBits: 1 | 1.5 | 2
  parity: 'none' | 'even' | 'odd'
  rts?: boolean
  dtr?: boolean
}

export interface SerialPortCallbacks {
  onData(data: string): void
  onDisconnected(path: string): void
}

export class SerialPortService {
  private currentPort: SerialPort | undefined
  private dataFormat: SerialDataFormat = 'ascii'
  private decoder = new TextDecoder()
  private abortOpening?: () => void
  private closing?: Promise<void>
  private intentionalClose?: SerialPort
  private readonly pendingWrites = new Set<(error: Error) => void>()
  private currentOptions: SerialPortOptions | undefined
  private readonly rawDataListeners = new Set<(data: Uint8Array) => void>()
  private readonly errorListeners = new Set<(error: Error) => void>()
  private readonly disconnectedListeners = new Set<(path: string) => void>()

  public async listPorts(): Promise<Array<{ path: string; label: string }>> {
    const ports = await SerialPort.list()
    return ports.map(({ path, friendlyName }) => ({ path, label: friendlyName || path }))
  }

  public async open(options: SerialPortOptions, callbacks: SerialPortCallbacks): Promise<string> {
    if (this.currentPort || this.closing) throw new Error('当前串口已打开或正在切换')

    return new Promise<string>((resolve, reject) => {
      this.decoder = new TextDecoder()
      let settled = false
      let port: SerialPort
      port = new SerialPort(options, (error) => {
        if (!error) return
        if (this.currentPort === port) {
          this.currentPort = undefined
          this.abortOpening = undefined
        }
        settled = true
        reject(error)
      })
      this.currentPort = port
      this.currentOptions = { ...options }

      this.abortOpening = () => {
        if (settled || this.currentPort !== port) return
        settled = true
        reject(new Error('串口连接已取消'))
      }
      port.once('open', () => {
        // A driver can complete an uncancellable native open after its owner has gone away.
        if (port !== this.currentPort) {
          if (port.isOpen && !port.closing)
            port.close((error) => {
              if (error) console.error('关闭已取消的串口失败', error)
            })
          return
        }
        if (settled) return
        void this.applySignalLevels(port, options)
          .then(() => {
            if (settled || this.currentPort !== port) return
            settled = true
            this.abortOpening = undefined
            resolve(`串口${options.path}打开成功`)
          })
          .catch((error: unknown) => {
            if (settled || this.currentPort !== port) return
            settled = true
            this.abortOpening = undefined
            void this.closeCurrentPort().then(() => reject(error), reject)
          })
      })
      port.on('data', (chunk: Uint8Array) => {
        if (this.currentPort !== port || this.closing) return
        for (const listener of this.rawDataListeners) listener(chunk)
        callbacks.onData(
          this.dataFormat === 'hex' ? toHex(chunk) : this.decoder.decode(chunk, { stream: true }),
        )
      })
      let disconnected = false
      const disconnect = (error: Error) => {
        if (disconnected || this.currentPort !== port) return
        disconnected = true
        this.abortOpening = undefined
        for (const fail of this.pendingWrites) fail(error)
        if (!settled) {
          settled = true
          reject(error)
        }
        if (this.intentionalClose !== port) {
          callbacks.onDisconnected(options.path)
          for (const listener of this.disconnectedListeners) listener(options.path)
        }
      }
      port.on('error', (error) => {
        if (this.currentPort !== port || disconnected) return
        for (const listener of this.errorListeners) listener(error)
        disconnect(error)
        // Drivers may report error without ever emitting close.
        void this.closeCurrentPort().catch((failure) => console.error('关闭异常串口失败', failure))
      })
      port.once('close', () => {
        disconnect(new Error('串口已断开'))
        if (this.currentPort === port) this.currentPort = undefined
      })
    })
  }

  public cancelPending(): void {
    this.abortOpening?.()
    this.abortOpening = undefined
  }

  public async close(options: Pick<SerialPortOptions, 'path'>): Promise<void> {
    if (this.closing) return this.closing
    if (this.currentPort?.path !== options.path) return
    await this.closeCurrentPort()
  }

  public setDataFormat(format: string): void {
    const next = format === 'hex' ? 'hex' : 'ascii'
    if (next !== this.dataFormat) this.decoder = new TextDecoder()
    this.dataFormat = next
  }

  public async send(data: string, format: SerialDataFormat): Promise<void> {
    const buffer = Buffer.from(data, format === 'hex' ? 'hex' : 'utf8')
    await this.sendBuffer(buffer)
  }

  public async sendBuffer(data: Uint8Array): Promise<void> {
    const port = this.currentPort
    if (!port?.isOpen) throw new Error('串口未打开或不可用')
    if (this.closing || this.pendingWrites.size >= 16) throw new Error('串口发送繁忙')
    const buffer = Buffer.from(data)
    let fail!: (error: Error) => void
    await new Promise<void>((resolve, reject) => {
      fail = reject
      this.pendingWrites.add(fail)
      // write 的回调只表示数据交给了 OS 缓冲，drain 才会等到数据真正写入设备；
      // 设备掉线/权限错误（如 Windows 上 GetOverlappedResult 失败）会在 drain 阶段抛出
      port.write(buffer, (writeError) => {
        if (writeError) {
          reject(writeError)
          return
        }
        if (port !== this.currentPort || !port.isOpen) return reject(new Error('串口已断开'))
        port.drain((drainError) => (drainError ? reject(drainError) : resolve()))
      })
    }).finally(() => this.pendingWrites.delete(fail))
  }

  public getConnectionInfo(): SerialPortOptions | undefined {
    if (!this.currentPort?.isOpen || !this.currentOptions) return undefined
    return { ...this.currentOptions, baudRate: this.currentPort.baudRate }
  }

  public async updateBaudRate(baudRate: number): Promise<void> {
    const port = this.currentPort
    if (!port?.isOpen) throw new Error('串口未打开或不可用')
    if (!Number.isInteger(baudRate) || baudRate <= 0) throw new Error('无效的串口波特率')
    if (port.baudRate === baudRate) return
    await new Promise<void>((resolve, reject) => {
      port.update({ baudRate }, (error) => (error ? reject(error) : resolve()))
    })
    if (this.currentPort !== port) throw new Error('串口已断开')
    if (this.currentOptions) this.currentOptions = { ...this.currentOptions, baudRate }
  }

  public async restoreConnection(options: SerialPortOptions): Promise<void> {
    const port = this.currentPort
    if (!port?.isOpen || port.path !== options.path || this.closing) throw new Error('原串口已断开')
    await this.updateBaudRate(options.baudRate)
    if (this.currentPort !== port) throw new Error('原串口已断开')
    await this.applySignalLevels(port, options)
  }

  private async applySignalLevels(port: SerialPort, options: SerialPortOptions): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      port.set({ dtr: options.dtr ?? true, rts: options.rts ?? false }, (error) =>
        error ? reject(error) : resolve(),
      )
    })
    if (this.currentPort !== port) throw new Error('串口已断开')
    this.currentOptions = { ...options }
  }

  public onRawData(listener: (data: Uint8Array) => void): () => void {
    this.rawDataListeners.add(listener)
    return () => this.rawDataListeners.delete(listener)
  }

  public onError(listener: (error: Error) => void): () => void {
    this.errorListeners.add(listener)
    return () => this.errorListeners.delete(listener)
  }

  public onDisconnected(listener: (path: string) => void): () => void {
    this.disconnectedListeners.add(listener)
    return () => this.disconnectedListeners.delete(listener)
  }

  private async closeCurrentPort(): Promise<void> {
    if (this.closing) return this.closing
    this.cancelPending()
    const port = this.currentPort
    for (const fail of this.pendingWrites) fail(new Error('串口已断开'))
    if (!port?.isOpen) {
      this.currentPort = undefined
      return
    }
    this.intentionalClose = port
    this.closing = new Promise<void>((resolve, reject) => {
      port.close((error) => (error ? reject(error) : resolve()))
    })
      .then(() => {
        if (this.currentPort === port) this.currentPort = undefined
      })
      .finally(() => {
        this.intentionalClose = undefined
        this.closing = undefined
      })
    return this.closing
  }
}

function toHex(chunk: Uint8Array): string {
  return Array.from(chunk, (byte) => byte.toString(16).padStart(2, '0').toUpperCase()).join('')
}
