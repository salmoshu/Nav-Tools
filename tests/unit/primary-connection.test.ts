// @vitest-environment node
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SerialPortMock } from 'serialport'
import { eventsMap as ipc, logRecordingService } from '../../electron/main/events'
import { PrimaryConnection } from '../../electron/main/services/PrimaryConnection'
import { extractSerialPortPath } from '@/core/serial/SerialService'

const ports = vi.hoisted(() => new Map<string, import('serialport').SerialPortMock>())
vi.mock('serialport', async (load) => {
  const actual = await load<typeof import('serialport')>()
  return {
    ...actual,
    SerialPort: class extends actual.SerialPortMock {
      constructor(...args: ConstructorParameters<typeof actual.SerialPortMock>) {
        super(...args)
        ports.set(args[0].path, this)
      }
    },
  }
})
const senders = new Map<number, ReturnType<typeof renderer>>()
vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
  webContents: { fromId: (id: number) => senders.get(id)?.sender },
}))
function renderer(id: number) {
  const sender = Object.assign(new EventEmitter(), {
    id,
    send: vi.fn(),
    isDestroyed: vi.fn(() => false),
  })
  return { sender }
}
const options = (path: string) =>
  ({ path, baudRate: 115200, dataBits: 8, stopBits: 1, parity: 'none' }) as const
let a: ReturnType<typeof renderer>
let b: ReturnType<typeof renderer>
function open(owner: typeof a, path: string) {
  return ipc['open-serial-port'](owner as never, options(path))
}
function send(owner: typeof a, connectionId: number, data = 'PING') {
  return ipc['send-data-chunk'](owner as never, {
    transport: 'serial',
    format: 'ascii',
    data,
    connectionId,
  })
}
function close(owner: typeof a, connectionId: number, path: string) {
  return ipc['close-serial-port'](owner as never, options(path), connectionId)
}
beforeEach(() => {
  a = renderer(1)
  b = renderer(2)
  senders.set(1, a)
  senders.set(2, b)
  for (const path of ['COM3', 'COM8']) SerialPortMock.binding.createPort(path, { record: true })
})
afterEach(async () => {
  for (const { sender } of senders.values()) sender.emit('destroyed')
  await Promise.all(
    [...ports.values()]
      .filter((p) => p.isOpen && !p.closing)
      .map((port) => new Promise<void>((resolve) => port.close(() => resolve()))),
  )
  await new Promise<void>((resolve) => setImmediate(resolve))
  SerialPortMock.binding.reset()
  ports.clear()
  senders.clear()
})

describe('primary connection isolation', () => {
  it('reserves the primary link before awaiting open and rejects all writes from a different window', async () => {
    const [first, second] = await Promise.allSettled([open(a, 'COM3'), open(b, 'COM8')])
    expect(second.status).toBe('rejected')
    if (first.status !== 'fulfilled') throw first.reason
    const id = first.value.connectionId
    await expect(send(b, id)).rejects.toThrow()
    await close(b, id, 'COM3')
    ipc['serial-data-format'](b as never, 'hex', id)
    ports.get('COM3')!.port!.emitData(Buffer.from('RX'))
    await vi.waitFor(() =>
      expect(a.sender.send).toHaveBeenCalledWith('serial-data-to-renderer', 'RX', id),
    )
    await send(a, id)
    expect(ports.get('COM3')!.port!.recording.toString()).toBe('PING')
    expect(ports.has('COM8')).toBe(false)
    await close(a, id, 'COM3')
    expect(ports.get('COM3')!.isOpen).toBe(false)
  })
  it('rejects stale sends and ignores delayed closes after reconnect, even on the same path', async () => {
    const first = await open(a, 'COM3')
    await close(a, first.connectionId, 'COM3')
    const next = await open(a, 'COM3')
    await close(a, first.connectionId, 'COM3')
    await expect(send(a, first.connectionId)).rejects.toThrow()
    await send(a, next.connectionId, 'OK')
    expect(ports.get('COM3')!.port!.recording.toString()).toBe('OK')
    await close(a, next.connectionId, 'COM3')
  })
  it('closes an errored port even if no close event follows the error and releases ownership', async () => {
    await open(a, 'COM3')
    const port = ports.get('COM3')!
    port.emit('error', new Error('device error'))
    await vi.waitFor(() => expect(port.isOpen).toBe(false))
    await vi.waitFor(() =>
      expect(a.sender.send).toHaveBeenCalledWith(
        'serial-disconnected',
        expect.objectContaining({ path: 'COM3' }),
      ),
    )
    const next = await open(b, 'COM8')
    await close(b, next.connectionId, 'COM8')
  })
  it('releases a reloaded page without closing a device on hash or subframe navigation', async () => {
    const { connectionId } = await open(a, 'COM3')
    a.sender.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false })
    a.sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
    await send(a, connectionId)
    a.sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    const next = await open(b, 'COM8')
    expect(a.sender.listenerCount('did-start-navigation')).toBe(0)
    expect(ports.get('COM3')!.isOpen).toBe(false)
    await expect(send(a, connectionId)).rejects.toThrow()
    await close(b, next.connectionId, 'COM8')
  })
  it('cancels only the matching serial handshake including an acknowledgement in transit', async () => {
    const session = await ipc['open-serial-port'](a as never, options('COM3'), 'ascii', 'first')
    await ipc['serial-connect-cancel'](b as never, 'first')
    await ipc['serial-connect-cancel'](a as never, 'previous')
    await ipc['network-connect-cancel'](a as never, 'first')
    await send(a, session.connectionId)
    await ipc['serial-connect-cancel'](a as never, 'first')
    expect(ports.get('COM3')!.isOpen).toBe(false)
    const late = ipc['open-serial-port'](a as never, options('COM8'), 'ascii', 'second')
    const rejected = expect(late).rejects.toThrow(/取消/)
    await ipc['serial-connect-cancel'](a as never, 'second')
    await rejected
    await vi.waitFor(() => expect(ports.get('COM8')!.isOpen).toBe(false))
  })

  it.each(['cancel', 'reload'])(
    'does not open a queued device after %s while a previous close drains',
    async (action) => {
      let finish!: () => void
      const primary = new PrimaryConnection(
        () =>
          new Promise<void>((resolve) => {
            finish = resolve
          }),
        vi.fn(),
      )
      const open = vi.fn(async () => {})
      await primary.open(a.sender as never, 'serial', 'COM3', open, 'one')
      const closing = primary.close(primary.current!)
      const queued = primary.open(b.sender as never, 'network', 'tcp', open, 'two')
      const rejected = expect(queued).rejects.toThrow(/取消/)
      if (action === 'cancel') await primary.cancel(b.sender as never, 'network', 'two')
      else b.sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
      await rejected
      finish()
      await closing
      expect(primary.current).toBeUndefined()
      expect(b.sender.listenerCount('did-start-navigation')).toBe(0)
      expect(open).toHaveBeenCalledTimes(1)
    },
  )

  it('cleans up a destroyed owner, including a connection still opening', async () => {
    const opening = open(a, 'COM3')
    a.sender.isDestroyed.mockReturnValue(true)
    a.sender.emit('destroyed')
    await Promise.allSettled([opening])
    await vi.waitFor(() => expect([...ports.values()].every((p) => !p.isOpen)).toBe(true))
    const next = await open(b, 'COM8')
    expect(next.connectionId).toBeGreaterThan(0)
    b.sender.isDestroyed.mockReturnValue(true)
    b.sender.emit('destroyed')
    await vi.waitFor(() => expect(ports.get('COM8')!.isOpen).toBe(false))
  })
  it('rejects a blocked drain on close so a send cannot complete in the next session', async () => {
    const { connectionId } = await open(a, 'COM3')
    const port = ports.get('COM3')!
    const drain = vi.spyOn(port, 'drain').mockReturnValue(undefined)
    const result = expect(send(a, connectionId)).rejects.toThrow('串口已断开')
    await vi.waitFor(() => expect(drain).toHaveBeenCalledTimes(1))
    await close(a, connectionId, 'COM3')
    await result
    const next = await open(b, 'COM8')
    await send(b, next.connectionId, 'next')
    expect(ports.get('COM8')!.port!.recording.toString()).toBe('next')
    await close(b, next.connectionId, 'COM8')
  })

  it('does not splice a partial UTF-8 code point across a HEX interval', async () => {
    const { connectionId } = await open(a, 'COM3')
    const port = ports.get('COM3')!
    port.emit('data', Buffer.from([0xe4, 0xb8]))
    ipc['serial-data-format'](a as never, 'hex', connectionId)
    port.emit('data', Buffer.from([0xff]))
    ipc['serial-data-format'](a as never, 'ascii', connectionId)
    port.emit('data', Buffer.from([0xad]))
    expect(a.sender.send).toHaveBeenCalledWith('serial-data-to-renderer', 'FF', connectionId)
    expect(a.sender.send).toHaveBeenCalledWith('serial-data-to-renderer', '\ufffd', connectionId)
    expect(a.sender.send).not.toHaveBeenCalledWith('serial-data-to-renderer', '中', connectionId)
    await close(a, connectionId, 'COM3')
  })

  it('records bytes in the main process before text conversion and stops on disconnect', async () => {
    const { connectionId } = await open(a, 'COM3')
    const write = vi.spyOn(logRecordingService, 'write')
    const stop = vi.spyOn(logRecordingService, 'stop')
    try {
      const port = ports.get('COM3')!.port!
      const bytes = Buffer.from([0x41, 0xff, 0x42, 0, 0xd3])
      port.emitData(bytes)
      await vi.waitFor(() => expect(write).toHaveBeenCalledWith(1, bytes))
      ipc['serial-data-format'](a as never, 'hex', connectionId)
      port.emitData(bytes)
      await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(2))
      expect(write.mock.calls[1]).toEqual([1, bytes])
      await close(a, connectionId, 'COM3')
      expect(stop).toHaveBeenCalledWith(1)
    } finally {
      write.mockRestore()
      stop.mockRestore()
    }
  })
  it('preserves native device paths, including by-id symlinks', () => {
    for (const path of [
      '/dev/ttyUSB0',
      '/dev/serial/by-id/usb-XYZ-001-if00-port0',
      '/dev/cu.usbserial-A12',
    ])
      expect(extractSerialPortPath(path)).toBe(path)
  })
})
