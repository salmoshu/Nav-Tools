import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useNmea } from '@/composables/gnss/useNmea'
import { createFileTimeline } from '@/composables/useFileTimeline'
import { createGnssSolverSession } from '@/composables/useGnssSolverSession'
import { NMEA_HEADING_TIMEOUT_MS } from '@/composables/gnss/useGnssAttitude'
import { parseNmeaHeading } from '@/core/data/NmeaHeading'
import { SolutionFileOrder } from '@/core/gnsslib/SolutionFileOrder'
import { headingExample, nmeaFix, sentence } from '../fixtures/nmea-heading'

describe('NMEA true heading', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    useNmea().clearData()
  })
  afterEach(() => {
    useNmea().clearData()
    vi.useRealTimers()
  })

  it('validates talker, range, marker, status and checksum without accepting course over ground', () => {
    expect(parseNmeaHeading(sentence('GNHDT,360.0,T'))).toEqual({ type: 'HDT', degrees: 0 })
    expect(parseNmeaHeading(sentence('HETHS,,V'))).toEqual({ type: 'THS', degrees: null })
    expect(parseNmeaHeading(sentence('GNTHS,123.6,V'))?.degrees).toBeNull()
    expect(parseNmeaHeading(sentence('GPHDT,62.3,T').replace('62.3', '12.3'))).toBeNull()
    for (const body of [
      'GNHDT,,T',
      'GPHDT,360.1,T',
      'GNTHS,-1,A',
      'GNTHS,,A',
      'GPHDT,1,M',
      'GNTHS,1,Z',
      'GPVTG,120.0,T',
      'GPRMC,000001,A,1,2',
    ]) {
      expect(parseNmeaHeading(sentence(body))).toBeNull()
    }
  })

  it.each(['GNSS', 'GNSS-Lib'])(
    'matches fragmented headings across midnight in %s and masks gaps',
    (workspace) => {
      const receiver = useNmea()
      const solver = createGnssSolverSession()
      solver.begin('dual', 'post')
      const gnss = workspace === 'GNSS'
      for (let i = 0; i < headingExample.length; i += 11) {
        const chunk = headingExample.slice(i, i + 11)
        if (gnss) receiver.processRawData(chunk)
        else solver.append(chunk)
      }
      const a = gnss ? receiver.attitude : solver.display.data.attitude
      const timeline = gnss ? createFileTimeline() : solver.display.timeline
      if (gnss)
        timeline.attachTimeline(receiver.statusEpochHistory.value, {
          mode: 'loaded',
          applyEpoch: receiver.applyTimelineEpoch,
        })
      else solver.attachTimeline()
      expect(a.source.value).toBe('nmea')
      const h = a.history.value
      expect(h.length).toBe(5)
      expect(h.duration).toBe(2000)
      expect(a.validCount.value).toBe(3)
      expect([0, 1, 2, 3, 4].map((i) => h.getValue('HEADING', i))).toEqual([
        359.9,
        360.2,
        null,
        null,
        0.5,
      ])
      const current = a.current(timeline)
      timeline.seekElapsedTime(0)
      expect(current.value?.heading).toBeCloseTo(359.9)
      expect(current.value?.rover).toEqual({ latitude: -31, longitude: -121, height: 30 })
      timeline.seekElapsedTime(500)
      expect(current.value?.heading).toBeCloseTo(0.2)
      timeline.seekElapsedTime(1000)
      expect(current.value).toMatchObject({ mb: null, heading: null, base: null, pitch: null })
      timeline.seekElapsedTime(1500)
      expect(current.value?.heading).toBeNull()
      timeline.seekElapsedTime(2000)
      expect(current.value?.heading).toBeCloseTo(0.5)
      solver.reset()
    },
  )

  it('never derives true heading from RMC, and never attaches a sentence across a source change', () => {
    const data = useNmea()
    data.processRawData(sentence('GNHDT,23,T') + nmeaFix('120000.00'))
    expect(data.attitude.source.value).toBeNull()
    data.clearData()
    data.processRawData(sentence('GNTHS,12,A'))
    expect(data.attitude.source.value).toBeNull()
  })

  it('includes the initial invalid GGA epochs when HDT is only sent after a fix', () => {
    const receiver = useNmea(),
      solver = createGnssSolverSession()
    solver.begin('hdt-only', 'post')
    const text =
      nmeaFix('235959.00') +
      nmeaFix('000000.00', '240424') +
      nmeaFix('000001.00', '240424') +
      sentence('GPHDT,78,T')
    receiver.processRawData(text)
    solver.append(text)
    for (const a of [receiver.attitude, solver.display.data.attitude]) {
      const h = a.history.value
      expect(h.length).toBe(3)
      expect(h.duration).toBe(2000)
      expect(a.validCount.value).toBe(1)
      expect(h.getValue('HEADING', 0)).toBeNull()
      expect(h.getValue('LAT', 0)).toBe(-31)
      expect(h.getValue('ALT', 1)).toBe(30)
    }
    solver.reset()
  })

  it('normalizes reverse RMC blocks without reversing HDT/THS or splitting midnight', () => {
    const input = headingExample
      .split(/(?=\$GPRMC,)/)
      .reverse()
      .join('')
    const solver = createGnssSolverSession()
    solver.begin('back', 'post')
    let emitted = ''
    const order = new SolutionFileOrder((text) => {
      emitted += text
      solver.append(text)
    })
    for (let i = 0; i < input.length; i += 17) order.push(input.slice(i, i + 17))
    order.finish()
    expect(emitted).toBe(headingExample.replaceAll('\r\n', '\n'))
    expect(solver.display.data.attitude.history.value.duration).toBe(2000)
    expect(solver.display.data.attitude.validCount.value).toBe(3)
    solver.reset()
  })

  it('expires the live pointer while preserving the historical reading, and ignores late updates', () => {
    vi.useFakeTimers()
    const solver = createGnssSolverSession()
    solver.begin('dual', 'realtime')
    const a = solver.display.data.attitude
    const current = a.current(solver.display.timeline)
    solver.append(nmeaFix('120000.00') + sentence('GNHDT,53,T'))
    expect(current.value?.heading).toBe(53)
    vi.advanceTimersByTime(NMEA_HEADING_TIMEOUT_MS)
    expect(current.value?.heading).toBeNull()
    solver.append(sentence('GNTHS,72,A'))
    expect(current.value?.heading).toBeNull()
    solver.append(nmeaFix('120003.00') + sentence('GNTHS,12,A'))
    expect(current.value?.heading).toBe(12)
    solver.attachTimeline()
    solver.display.timeline.seekElapsedTime(0)
    expect(current.value?.heading).toBe(53)
    solver.reset()
  })
})
