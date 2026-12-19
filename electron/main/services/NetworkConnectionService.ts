import dgram, { type RemoteInfo, type Socket as UdpSocket } from 'node:dgram'
import net, { type Socket as TcpSocket } from 'node:net'

export type NetworkProtocol = 'tcp' | 'udp'
export type NetworkDataFormat = 'ascii' | 'hex'

export interface NetworkConnectionOptions {
  protocol: NetworkProtocol
  host: string
  port: number
}

export interface NetworkCallbacks {
  onData(data: string): void
  onDisconnected(options: NetworkConnectionOptions, reason?: string): void
}

// 对端断电/拔线时 TCP 不会收到 FIN/RST（半开连接），只能靠 keepalive 探针发现。
// initialDelay 为空闲毫秒数；Windows 上随后的探针间隔/次数取系统默认（1s×10），
// 即拔线后约 15s 内触发 close → onDisconnected，工具栏开关随之复位。
const TCP_KEEPALIVE_IDLE_MS = 5000

export class NetworkConnectionService {
  private tcpSocket: TcpSocket | undefined
  private udpSocket: UdpSocket | undefined
  private currentOptions: NetworkConnectionOptions | undefined
  private lastUdpRemote: RemoteInfo | undefined
  private dataFormat: NetworkDataFormat = 'ascii'
  private decoder = new TextDecoder()
  private readonly rawDataListeners = new Set<(data: Uint8Array) => void>()

  /** 原始字节流订阅:不受控制台 hex/ascii 显示格式切换影响 */
  public onRawData(listener: (data: Uint8Array) => void): () => void {
    this.rawDataListeners.add(listener)
    return () => this.rawDataListeners.delete(listener)
  }

  private closing?: Promise<void>
  private connecting = false
  private cancelOpen: ((error: Error) => void) | undefined

  public async open(options: NetworkConnectionOptions, callbacks: NetworkCallbacks): Promise<void> {
    if (this.connecting) throw new Error('网络连接正在建立')
    if (this.closing || this.tcpSocket || this.udpSocket) await this.close()
    if (this.connecting || this.tcpSocket || this.udpSocket) throw new Error('网络连接已更改')
    this.lastUdpRemote = undefined
    this.decoder = new TextDecoder()
    this.currentOptions = { ...options, host: options.host.trim() }
    this.connecting = true
    const resolvedOptions = this.currentOptions
    let cancel: typeof this.cancelOpen
    try {
      await new Promise<void>((resolve, reject) => {
        this.cancelOpen = cancel = reject
        if (resolvedOptions.protocol === 'tcp')
          void this.openTcp(resolvedOptions, callbacks, resolve, reject)
        else void this.openUdp(resolvedOptions, callbacks, resolve, reject)
      })
    } catch (error) {
      if (this.currentOptions === resolvedOptions) await this.close()
      throw error
    } finally {
      if (this.cancelOpen === cancel) {
        this.connecting = false
        this.cancelOpen = undefined
      }
    }
  }

  /** 终止正在进行的连接尝试: 摧毁底层 socket 并让 open() 以取消错误结束 */
  public cancelPending(): void {
    if (!this.connecting) return
    void this.close()
  }

  public close(): Promise<void> {
    if (this.closing) return this.closing
    const closing = this.closeSockets().finally(() => {
      if (this.closing === closing) this.closing = undefined
    })
    this.closing = closing
    return closing
  }

  private async closeSockets(): Promise<void> {
    const cancel = this.cancelOpen
    this.cancelOpen = undefined
    this.connecting = false
    cancel?.(new Error('已取消连接'))
    const tcpSocket = this.tcpSocket
    const udpSocket = this.udpSocket
    this.tcpSocket = undefined
    this.udpSocket = undefined
    this.currentOptions = undefined
    this.lastUdpRemote = undefined

    if (tcpSocket && !tcpSocket.destroyed) {
      await new Promise<void>((resolve) => {
        tcpSocket.once('close', resolve)
        tcpSocket.destroy()
      })
    }
    if (udpSocket) {
      await new Promise<void>((resolve) => {
        try {
          udpSocket.close(resolve)
        } catch {
          resolve()
        }
      })
    }
  }

  public setDataFormat(format: string): void {
    const next = format === 'hex' ? 'hex' : 'ascii'
    if (next !== this.dataFormat) this.decoder = new TextDecoder()
    this.dataFormat = next
  }

  public getTcpTarget(): { host: string; port: number } | undefined {
    if (this.tcpSocket?.readyState !== 'open' || this.currentOptions?.protocol !== 'tcp') return
    return { host: this.currentOptions.host, port: this.currentOptions.port }
  }

  public getConnectionInfo(): NetworkConnectionOptions | undefined {
    if (!this.currentOptions || (!this.udpSocket && this.tcpSocket?.readyState !== 'open')) return
    return { ...this.currentOptions }
  }

  public async sendTcp(data: Uint8Array): Promise<void> {
    const socket = this.tcpSocket
    if (!socket || socket.destroyed || socket.readyState !== 'open')
      throw new Error('工具栏 TCP 连接不可用，请先在数据接入中建立连接')

    await new Promise<void>((resolve, reject) => {
      socket.write(Buffer.from(data), (error) => (error ? reject(error) : resolve()))
    })
  }

  public async send(data: string, format: NetworkDataFormat): Promise<void> {
    const buffer = Buffer.from(data, format === 'hex' ? 'hex' : 'utf8')
    await this.sendBuffer(buffer)
  }

  public async sendBuffer(data: Uint8Array): Promise<void> {
    const buffer = Buffer.from(data)
    if (this.tcpSocket && !this.tcpSocket.destroyed) {
      await this.sendTcp(buffer)
      return
    }

    if (this.udpSocket && this.lastUdpRemote) {
      const remote = this.lastUdpRemote
      await new Promise<void>((resolve, reject) => {
        this.udpSocket?.send(buffer, remote.port, remote.address, (error) =>
          error ? reject(error) : resolve(),
        )
      })
      return
    }

    throw new Error('网络连接不可用；UDP 需要先接收到一个远端数据包')
  }

  private openTcp(
    options: NetworkConnectionOptions,
    callbacks: NetworkCallbacks,
    resolve: () => void,
    reject: (error: Error) => void,
  ): void {
    let settled = false
    let opened = false
    const settle = (fn: () => void) => {
      if (settled) return
      settled = true
      fn()
    }
    const socket = net.createConnection({ host: options.host, port: options.port })
    this.tcpSocket = socket

    socket.setNoDelay(true)
    socket.setKeepAlive(true, TCP_KEEPALIVE_IDLE_MS)
    socket.once('connect', () => {
      if (this.tcpSocket !== socket) return
      opened = true
      settle(resolve)
    })
    socket.on('data', (chunk) => {
      if (this.tcpSocket !== socket) return
      for (const listener of this.rawDataListeners) listener(chunk)
      callbacks.onData(this.formatData(chunk))
    })
    socket.on('error', (error) => {
      if (this.tcpSocket !== socket) return
      if (!settled) settle(() => reject(error))
      socket.destroy()
    })
    socket.once('close', (hadError) => {
      if (this.tcpSocket !== socket) return
      this.tcpSocket = undefined
      if (this.currentOptions === options) this.currentOptions = undefined
      if (!settled) {
        settle(() => reject(new Error('连接已取消')))
        return
      }
      if (opened) {
        callbacks.onDisconnected(options, hadError ? 'TCP 连接异常关闭' : 'TCP 连接已关闭')
      }
    })
  }

  private openUdp(
    options: NetworkConnectionOptions,
    callbacks: NetworkCallbacks,
    resolve: () => void,
    reject: (error: Error) => void,
  ): void {
    let settled = false
    let opened = false
    const settle = (fn: () => void) => {
      if (settled) return
      settled = true
      fn()
    }
    const socket = dgram.createSocket('udp4')
    this.udpSocket = socket

    socket.on('message', (message, remote) => {
      if (this.udpSocket !== socket) return
      this.lastUdpRemote = remote
      for (const listener of this.rawDataListeners) listener(message)
      callbacks.onData(this.formatData(message))
    })
    socket.once('listening', () => {
      if (this.udpSocket !== socket) {
        try {
          socket.close()
        } catch {
          /* Already closed while the bind was pending. */
        }
        return
      }
      opened = true
      settle(resolve)
    })
    socket.on('error', (error) => {
      if (this.udpSocket !== socket) return
      if (!settled) settle(() => reject(error))
      try {
        socket.close()
      } catch {
        disconnected()
      }
    })
    const disconnected = () => {
      if (this.udpSocket !== socket) return
      this.udpSocket = undefined
      this.lastUdpRemote = undefined
      if (this.currentOptions === options) this.currentOptions = undefined
      if (!settled) {
        settle(() => reject(new Error('连接已取消')))
        return
      }
      if (opened) callbacks.onDisconnected(options, 'UDP 监听已关闭')
    }
    socket.once('close', disconnected)
    socket.bind(options.port, options.host)
  }

  private formatData(data: Uint8Array): string {
    return this.dataFormat === 'hex'
      ? Array.from(data, (byte) => byte.toString(16).padStart(2, '0').toUpperCase()).join('')
      : this.decoder.decode(data, { stream: this.currentOptions?.protocol === 'tcp' })
  }
}
