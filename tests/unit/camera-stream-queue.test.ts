import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { MessagePortMain } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CameraStreamService } from '../../electron/main/services/CameraStreamService'
import type { CameraStreamConnection } from '@/core/camera/CameraStreamProtocol'

const { spawn } = vi.hoisted(() => ({ spawn: vi.fn() }))
vi.mock('node:child_process', () => ({ spawn, default: { spawn } }))

function mockPort() {
  return Object.assign(new EventEmitter(), {
    postMessage: vi.fn(),
    start: vi.fn(),
    close: vi.fn(),
  })
}

function mockProcess() {
  return Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: vi.fn(),
    killed: false,
  })
}

function start() {
  const ports: ReturnType<typeof mockPort>[] = []
  const processes: ReturnType<typeof mockProcess>[] = []
  const connections: CameraStreamConnection[] = []
  const send = vi.fn()
  spawn.mockImplementation(() => {
    const process = mockProcess()
    processes.push(process)
    return process
  })
  const service = new CameraStreamService('ffmpeg')
  const openPort = (description: CameraStreamConnection) => {
    const port = mockPort()
    connections.push(description)
    ports.push(port)
    return port as unknown as MessagePortMain
  }
  service.start(1, 'rtsp://127.0.0.1/video', { isDestroyed: () => false, send, openPort })
  return { service, ports, processes, send, connections }
}

afterEach(() => {
  vi.useRealTimers()
  spawn.mockReset()
})

describe('camera video transport', () => {
  it('limits pending bytes on the dedicated port and resumes in order after acknowledgement', async () => {
    const {
      service,
      processes: [process],
      ports: [port],
      send,
    } = start()
    try {
      const received = () => port.postMessage.mock.calls.map(([chunk]) => chunk[0])
      for (let i = 1; i <= 5; i++) process.stdout.write(Buffer.from([i]))
      expect(received()).toEqual([1, 2, 3, 4])
      expect(process.stdout.isPaused()).toBe(true)
      expect(service.listActive()[0].status).toBe('connecting')
      port.emit('message', { data: 'consumed' })
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      expect(received()).toEqual([1, 2, 3, 4, 5])
      port.emit('message', { data: 'presented' })
      expect(service.listActive()[0].status).toBe('playing')
      expect(send.mock.calls.map(([channel]) => channel)).toEqual([
        'camera-stream-status',
        'camera-stream-status',
      ])
      service.stop(1)
      port.emit('message', { data: 'consumed' })
      port.emit('message', { data: 'unsupported' })
      process.stdout.write(Buffer.from([6]))
      expect(process.kill).toHaveBeenCalledOnce()
      expect(port.close).toHaveBeenCalledOnce()
      expect(spawn).toHaveBeenCalledOnce()
      expect(service.listActive()).toEqual([])
      expect(received()).toEqual([1, 2, 3, 4, 5])
    } finally {
      service.stopAll()
    }
  })

  it('remuxes AVC, falls back for an unsupported decoder, and ignores the retired session', () => {
    const { service, processes, ports, connections } = start()
    try {
      expect(spawn.mock.calls[0][1]).toContain('copy')
      expect(spawn.mock.calls[0][1]).not.toContain('mjpeg')
      ports[0].emit('message', { data: 'unsupported' })
      expect(processes[0].kill).toHaveBeenCalledOnce()
      expect(ports[0].close).toHaveBeenCalledOnce()
      expect(spawn.mock.calls[1][1]).toContain('mjpeg')
      expect(connections).toEqual([
        { sessionId: 1, mode: 'avc' },
        { sessionId: 2, mode: 'jpeg' },
      ])
      ports[0].emit('message', { data: 'presented' })
      ports[0].emit('close')
      processes[0].emit('close', 1)
      expect(service.listActive()[0].status).toBe('connecting')
      ports[1].emit('message', { data: 'presented' })
      expect(service.listActive()[0].status).toBe('playing')
      ports[1].emit('close')
      expect(service.listActive()).toEqual([])
    } finally {
      service.stopAll()
    }
  })

  it('tries TCP on network failure and never retries after a manual stop', () => {
    vi.useFakeTimers()
    const { service, processes, connections } = start()
    vi.advanceTimersByTime(10_000)
    expect(spawn.mock.calls[1][1]).toContain('tcp')
    expect(connections[1].mode).toBe('avc')
    service.stopAll()
    processes[1].emit('close', 1)
    vi.advanceTimersByTime(60_000)
    expect(spawn).toHaveBeenCalledTimes(2)
    expect(service.listActive()).toEqual([])
  })

  it('distinguishes a disconnected camera from a stalled decoder after a final partial frame', () => {
    vi.useFakeTimers()
    const { service, processes, ports } = start()
    ports[0].emit('message', { data: 'presented' })
    processes[0].stdout.write(Buffer.from([1]))
    vi.advanceTimersByTime(10_000)
    expect(service.listActive()).toEqual([])
    expect(spawn).toHaveBeenCalledOnce()
  })

  it('recovers when bytes keep arriving but the decoder stops drawing', () => {
    vi.useFakeTimers()
    const { service, processes, ports, connections } = start()
    ports[0].emit('message', { data: 'presented' })
    for (let i = 0; i < 10; i++) {
      processes[0].stdout.write(Buffer.from([1]))
      ports[0].emit('message', { data: 'consumed' })
      vi.advanceTimersByTime(1000)
    }
    expect(connections[1].mode).toBe('jpeg')
    ports[1].emit('message', { data: 'presented' })
    vi.advanceTimersByTime(10_000)
    expect(service.listActive()).toEqual([])
    expect(spawn).toHaveBeenCalledTimes(2)
  })
})
