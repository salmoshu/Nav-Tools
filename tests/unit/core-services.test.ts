import { describe, expect, it, vi } from 'vitest'
import { IncomingDataRouter } from '@/core/data/IncomingDataRouter'
import { ActiveDataTransport } from '@/core/device/ActiveDataTransport'
import {
  NmeaStreamParser,
  calculateNmeaChecksum,
  validateNmeaChecksum,
} from '@/core/data/NmeaStreamParser'
import type { IpcListener, IpcTransport } from '@/core/platform/IpcTransport'
import { NetworkService, validateNetworkOptions } from '@/core/network/NetworkService'
import { SerialService, extractSerialPortPath } from '@/core/serial/SerialService'
import { resolveTheme } from '@/core/theme/theme'

class MockIpc implements IpcTransport {
  public listeners = new Map<string, IpcListener>()
  public invoke = vi.fn(async () => [])
  public send = vi.fn()

  public on(channel: string, listener: IpcListener): () => void {
    this.listeners.set(channel, listener)
    return () => this.listeners.delete(channel)
  }
}

describe('SerialService', () => {
  it('normalizes a Windows friendly port label and delegates IPC calls', async () => {
    const ipc = new MockIpc()
    const service = new SerialService(ipc)
    expect(extractSerialPortPath('USB Serial Device (COM12)')).toBe('COM12')
    await service.listPorts()
    expect(ipc.invoke).toHaveBeenCalledWith('search-serial-ports')
  })

  it('targets only the pending serial request and releases its late acknowledgement by id', async () => {
    const ipc = new MockIpc()
    const service = new SerialService(ipc)
    const options = {
      path: 'COM3',
      baudRate: 115200,
      dataBits: 8,
      stopBits: 1,
      parity: 'none',
    } as const
    let ack!: (result: never) => void
    ipc.invoke.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          ack = resolve
        }),
    )
    const pending = service.open(options)
    const token = ipc.invoke.mock.calls[0][3]
    expect(token).toEqual(expect.any(String))
    await service.close(options)
    expect(ipc.invoke).toHaveBeenLastCalledWith('serial-connect-cancel', token)
    ipc.invoke.mockResolvedValueOnce({ connectionId: 42 } as never)
    expect(await service.open(options)).toBe(42)
    ack({ connectionId: 41 } as never)
    await expect(pending).rejects.toThrow(/取消/)
    expect(ipc.invoke).toHaveBeenLastCalledWith('close-serial-port', options, 41)
    await service.close(options)
    expect(ipc.invoke).toHaveBeenLastCalledWith('close-serial-port', options, 42)
  })

  it('delivers serial data through a removable subscription', () => {
    const ipc = new MockIpc()
    const listener = vi.fn()
    const service = new SerialService(ipc)
    const remove = service.onData(listener)
    service.inbox.begin()
    const incoming = ipc.listeners.get('serial-data-to-renderer')!
    incoming({}, 'stale', 3)
    incoming({}, 'payload', 4)
    expect(listener).not.toHaveBeenCalled()
    service.inbox.activate(4)
    incoming({}, 'stale after reopen', 3)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledWith('payload')
    remove()
    expect(ipc.listeners.has('serial-data-to-renderer')).toBe(false)
  })
})

describe('NetworkService', () => {
  it('validates endpoints and delegates TCP/UDP connections', async () => {
    const ipc = new MockIpc()
    const service = new NetworkService(ipc)
    const options = { protocol: 'udp' as const, host: '0.0.0.0', port: 9000 }
    expect(validateNetworkOptions(options)).toBeUndefined()
    expect(validateNetworkOptions({ ...options, port: 70000 })).toContain('65535')
    ipc.invoke.mockResolvedValueOnce({ connectionId: 1 } as never)
    await service.open(options)
    expect(ipc.invoke).toHaveBeenCalledWith(
      'open-network-connection',
      options,
      'ascii',
      expect.any(String),
    )
  })

  it('closes a cancelled network connection if its success acknowledgement is late', async () => {
    const ipc = new MockIpc()
    const net = new NetworkService(ipc)
    let complete!: (id: never) => void
    ipc.invoke.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve
        }),
    )
    const options = { host: 'localhost', port: 2000, protocol: 'tcp' as const }
    const first = net.open(options)
    const token = ipc.invoke.mock.calls[0][3]
    await net.cancelPending()
    expect(ipc.invoke).toHaveBeenCalledWith('network-connect-cancel', token)
    ipc.invoke.mockResolvedValueOnce({ connectionId: 92 } as never)
    expect(await net.open(options)).toBe(92)
    complete({ connectionId: 91 } as never)
    await expect(first).rejects.toThrow('取消')
    expect(ipc.invoke).toHaveBeenCalledWith('close-network-connection', 91)
    await net.close()
    expect(ipc.invoke).toHaveBeenLastCalledWith('close-network-connection', 92)
  })
  it('binds outgoing requests to the active connection', () => {
    const transport = new ActiveDataTransport()
    expect(() => transport.message('AA', 'hex')).toThrow()
    transport.activate('network', 17)
    expect(transport.message('AA', 'hex')).toEqual({
      transport: 'network',
      connectionId: 17,
      data: 'AA',
      format: 'hex',
    })
    transport.clear('network')
    expect(transport.current).toBeUndefined()
  })
})

describe('IncomingDataRouter', () => {
  it('decodes motor hex once and routes it to active panels', () => {
    const targets = {
      appendGnss: vi.fn(),
      appendRaw: vi.fn(),
      appendPlot: vi.fn(),
      decodeMotorHex: vi.fn(() => '{"speed":1}\n'),
    }
    const router = new IncomingDataRouter(targets)
    router.route('AABB', {
      activeDataModes: ['motor'],
      activeWindowIds: ['raw-messages', 'plot'],
      displayFormat: 'hex',
      dataParser: 'raw',
    })
    expect(targets.decodeMotorHex).toHaveBeenCalledOnce()
    expect(targets.appendRaw).toHaveBeenCalledWith('AABB\n{"speed":1}\n')
    expect(targets.appendPlot).toHaveBeenCalledWith('{"speed":1}\n')
  })

  it('feeds structured flow data even when the plot panel is not open', () => {
    const targets = {
      appendGnss: vi.fn(),
      appendRaw: vi.fn(),
      appendPlot: vi.fn(),
      decodeMotorHex: vi.fn((data: string) => data),
    }
    const router = new IncomingDataRouter(targets)

    router.route('speed=LOW(3)\n', {
      activeDataModes: ['flow'],
      activeWindowIds: ['flow-parameters'],
      displayFormat: 'ascii',
      dataParser: 'regex',
    })

    expect(targets.appendPlot).toHaveBeenCalledWith('speed=LOW(3)\n')
    expect(targets.appendGnss).not.toHaveBeenCalled()
  })

  it('routes NMEA to status parsing independently of the active application', () => {
    const targets = {
      appendGnss: vi.fn(),
      appendRaw: vi.fn(),
      appendPlot: vi.fn(),
      decodeMotorHex: vi.fn((data: string) => data),
    }
    const router = new IncomingDataRouter(targets)
    const sentence = '$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*47\n'

    router.route(sentence, {
      activeDataModes: ['general'],
      activeWindowIds: ['raw-messages'],
      displayFormat: 'ascii',
      dataParser: 'nmea',
    })

    expect(targets.appendGnss).toHaveBeenCalledWith(sentence)
    expect(targets.appendRaw).toHaveBeenCalledWith(sentence)
    expect(targets.appendPlot).not.toHaveBeenCalled()
  })

  it('routes RTKLIB POS rows to the GNSS solution parser', () => {
    const targets = {
      appendGnss: vi.fn(),
      appendRaw: vi.fn(),
      appendPlot: vi.fn(),
      decodeMotorHex: vi.fn((data: string) => data),
    }
    const router = new IncomingDataRouter(targets)

    router.route('2024/04/26 03:21:26.000 39.98 116.47 63.7 1 20\n', {
      activeDataModes: ['general'],
      activeWindowIds: [],
      displayFormat: 'ascii',
      dataParser: 'rtklib-pos',
    })

    expect(targets.appendGnss).toHaveBeenCalledOnce()
    expect(targets.appendRaw).not.toHaveBeenCalled()
  })
})

describe('NMEA and theme utilities', () => {
  it('validates checksums and preserves incomplete stream chunks', () => {
    const sentence = '$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,'
    const complete = `${sentence}*${calculateNmeaChecksum(sentence)}`
    expect(validateNmeaChecksum(complete)).toBe(true)

    const parser = new NmeaStreamParser()
    expect(parser.push(complete.slice(0, 20))).toEqual([])
    expect(parser.push(complete.slice(20))).toEqual([complete])
  })

  it('parses every complete sentence when one chunk exceeds the safety buffer', () => {
    const sentence = '$GPGGA,123519.10,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,'
    const complete = `${sentence}*${calculateNmeaChecksum(sentence)}`
    const parser = new NmeaStreamParser()

    expect(parser.push(Array.from({ length: 1_000 }, () => complete).join('\n'))).toHaveLength(
      1_000,
    )
  })

  it('resolves system theme without depending on Vue or the DOM', () => {
    expect(resolveTheme('system', true)).toBe('dark')
    expect(resolveTheme('light', true)).toBe('light')
  })
})
