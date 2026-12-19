import { afterEach, expect, it, vi } from 'vitest'
import { StreamFormatProbe } from '@/core/data/StreamFormatProbe'
import type { FormatDetection } from '@/core/data/DataFormat'

afterEach(() => vi.useRealTimers())

function fixture() {
  vi.useFakeTimers()
  const resolved = vi.fn()
  const detected = vi.fn()
  const detect = vi.fn((bytes: Uint8Array): FormatDetection | undefined =>
    bytes[0] === 36
      ? { format: bytes.at(-1) === 211 ? 'nmea-rtcm3' : 'nmea', evidence: 'content' }
      : undefined,
  )
  const probe = new StreamFormatProbe({ detect, detected, resolved, acceptsMixed: () => true })
  probe.begin('serial')
  return { probe, detect, detected, resolved }
}

it.each(['disconnect', 'grace period'] as const)(
  'rescans a short final block at %s and resolves once',
  (reason) => {
    const { probe, resolved } = fixture()
    const prefix = new Uint8Array(2048)
    prefix[0] = 36
    probe.push(prefix, true)
    probe.queue('display', 'decoded')
    vi.advanceTimersByTime(1199)
    probe.push(Uint8Array.of(211), true)
    expect(resolved).not.toHaveBeenCalled()
    if (reason === 'disconnect') probe.finish()
    else vi.advanceTimersByTime(1)
    expect(resolved).toHaveBeenCalledWith(
      'serial',
      expect.objectContaining({ format: 'nmea-rtcm3' }),
      [Uint8Array.from([...prefix, 211])],
      [{ display: 'display', decoded: 'decoded' }],
    )
    vi.runAllTimers()
    expect(probe.finished).toBe(true)
    expect(resolved).toHaveBeenCalledTimes(1)
  },
)

it('preserves an oversized final packet without scanning more than 64 KiB', () => {
  const { probe, resolved, detect } = fixture()
  const packet = Uint8Array.from({ length: 100000 }, (_, i) => i % 251)
  probe.push(packet, true)
  expect(detect.mock.calls[0][0]).toHaveLength(65536)
  const [, , blocks] = resolved.mock.calls[0]
  expect(Buffer.concat(blocks).equals(Buffer.from(packet))).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
})

it('cancels timers and old bytes on reconnect and passes through non-native text', () => {
  const { probe, resolved } = fixture()
  probe.push(Uint8Array.of(36), true)
  probe.queue('stale', 'stale')
  probe.begin('network')
  probe.queue('current', 'decoded')
  probe.push(Uint8Array.of(36), false)
  expect(resolved).toHaveBeenCalledWith(
    'network',
    expect.objectContaining({ format: 'nmea' }),
    [Uint8Array.of(36)],
    [{ display: 'current', decoded: 'decoded' }],
  )
  vi.runAllTimers()
  expect(resolved).toHaveBeenCalledTimes(1)
})

it('times out on unknown input without losing queued text', () => {
  const { probe, resolved } = fixture()
  probe.push(Uint8Array.of(0), true)
  probe.queue('00', 'raw')
  vi.advanceTimersByTime(5000)
  expect(resolved).toHaveBeenCalledWith(
    'serial',
    undefined,
    [Uint8Array.of(0)],
    [{ display: '00', decoded: 'raw' }],
  )
})
