// @vitest-environment node

import dgram from 'node:dgram'
import { EventEmitter } from 'node:events'
import net from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NetworkConnectionService } from '../../electron/main/services/NetworkConnectionService'

const service = new NetworkConnectionService()

afterEach(async () => {
  await service.close()
  vi.restoreAllMocks()
})

describe('NetworkConnectionService', () => {
  it('ignores late callbacks after a cancelled dial and clears the UTF-8 decoder on format change', async () => {
    function makeSocket() {
      const socket = Object.assign(new EventEmitter(), {
        readyState: 'open',
        destroyed: false,
        setNoDelay: vi.fn(),
        setKeepAlive: vi.fn(),
        destroy: vi.fn(() => {
          socket.destroyed = true
          queueMicrotask(() => socket.emit('close', false))
        }),
      })
      return socket
    }
    const first = makeSocket(),
      second = makeSocket()
    vi.spyOn(net, 'createConnection')
      .mockReturnValueOnce(first as unknown as net.Socket)
      .mockReturnValueOnce(second as unknown as net.Socket)
    const events = { onData: vi.fn(), onDisconnected: vi.fn() }
    const cancelled = service.open({ protocol: 'tcp', host: '127.0.0.1', port: 9991 }, events)
    service.cancelPending()
    await expect(cancelled).rejects.toThrow(/取消/)
    await service.close()
    const endpoint = { protocol: 'tcp' as const, host: '127.0.0.1', port: 9992 }
    const opened = service.open(endpoint, events)
    second.emit('connect')
    await opened
    first.emit('error', new Error('late cancellation'))
    first.emit('connect')
    first.emit('data', Buffer.from('stale'))
    expect(events.onDisconnected).not.toHaveBeenCalled()
    expect(events.onData).not.toHaveBeenCalled()
    expect(service.getConnectionInfo()).toEqual(endpoint)
    const data = Buffer.from('串')
    second.emit('data', data.subarray(0, 2))
    second.emit('data', data.subarray(2))
    expect(events.onData).toHaveBeenLastCalledWith('串')
    second.emit('data', data.subarray(0, 1))
    service.setDataFormat('hex')
    second.emit('data', Buffer.from([0xf0]))
    expect(events.onData).toHaveBeenLastCalledWith('F0')
    service.setDataFormat('ascii')
    second.emit('data', Buffer.from('ok'))
    expect(events.onData).toHaveBeenLastCalledWith('ok')
    second.emit('close', true)
    expect(events.onDisconnected).toHaveBeenCalledTimes(1)
    expect(service.getConnectionInfo()).toBeUndefined()
  })

  it('does not reuse a previous UDP peer and waits for pending close before rebinding', async () => {
    const port = await findFreeUdpPort()
    const endpoint = { protocol: 'udp' as const, host: '127.0.0.1', port }
    const events = { onData: vi.fn(), onDisconnected: vi.fn() }
    const first = service.open(endpoint, events)
    service.cancelPending()
    await expect(first).rejects.toThrow(/取消/)
    await service.open(endpoint, events)
    const sender = dgram.createSocket('udp4')
    try {
      sender.send(Buffer.from('peer'), port, endpoint.host)
      await vi.waitFor(() => expect(events.onData).toHaveBeenCalledWith('peer'))
      await service.close()
      await service.open(endpoint, events)
      await expect(service.sendBuffer(Uint8Array.of(1))).rejects.toThrow(/UDP/)
      expect(events.onDisconnected).not.toHaveBeenCalled()
    } finally {
      sender.close()
    }
  })

  it('receives TCP stream data', async () => {
    const server = net.createServer((socket) => socket.write('tcp-payload'))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('TCP test server did not bind')

    const received = new Promise<string>((resolve) => {
      void service.open(
        { protocol: 'tcp', host: '127.0.0.1', port: address.port },
        { onData: resolve, onDisconnected: vi.fn() },
      )
    })
    await expect(received).resolves.toBe('tcp-payload')
    await service.close()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  it('writes binary camera commands through the existing toolbar TCP connection', async () => {
    let connectionCount = 0
    let resolvePacket: (packet: Buffer) => void = () => undefined
    const receivedPacket = new Promise<Buffer>((resolve) => {
      resolvePacket = resolve
    })
    const server = net.createServer((socket) => {
      connectionCount += 1
      socket.once('data', resolvePacket)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('TCP test server did not bind')

    await service.open(
      { protocol: 'tcp', host: '127.0.0.1', port: address.port },
      { onData: vi.fn(), onDisconnected: vi.fn() },
    )
    await service.sendTcp(Uint8Array.from([0xab, 0xcd, 0x12, 0x34]))

    await expect(receivedPacket).resolves.toEqual(Buffer.from([0xab, 0xcd, 0x12, 0x34]))
    expect(connectionCount).toBe(1)
    await service.close()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  it('rejects camera commands when the toolbar TCP connection is closed', async () => {
    await expect(service.sendTcp(Uint8Array.from([0x01]))).rejects.toThrow('工具栏 TCP 连接不可用')
  })

  it('enables TCP keepalive so an unplugged peer is detected instead of staying green', async () => {
    const keepAlive = vi.spyOn(net.Socket.prototype, 'setKeepAlive')
    const server = net.createServer()
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('TCP test server did not bind')

    try {
      await service.open(
        { protocol: 'tcp', host: '127.0.0.1', port: address.port },
        { onData: vi.fn(), onDisconnected: vi.fn() },
      )
      expect(keepAlive).toHaveBeenCalledWith(true, expect.any(Number))
    } finally {
      keepAlive.mockRestore()
      await service.close()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('receives UDP datagrams on the configured local endpoint', async () => {
    const port = await findFreeUdpPort()
    const received = new Promise<string>((resolve) => {
      void service
        .open(
          { protocol: 'udp', host: '127.0.0.1', port },
          { onData: resolve, onDisconnected: vi.fn() },
        )
        .then(() => {
          const sender = dgram.createSocket('udp4')
          sender.send(Buffer.from('udp-payload'), port, '127.0.0.1', () => sender.close())
        })
    })
    await expect(received).resolves.toBe('udp-payload')
  })
})

async function findFreeUdpPort(): Promise<number> {
  const socket = dgram.createSocket('udp4')
  await new Promise<void>((resolve) => socket.bind(0, '127.0.0.1', resolve))
  const address = socket.address()
  await new Promise<void>((resolve) => socket.close(resolve))
  return address.port
}
