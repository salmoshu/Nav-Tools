import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useNmea } from '@/composables/gnss/useNmea'
import { calculateNmeaChecksum } from '@/core/data/NmeaStreamParser'
import { useGnssStore } from '@/stores/gnss'

function withChecksum(sentenceWithoutChecksum: string): string {
  return `${sentenceWithoutChecksum}*${calculateNmeaChecksum(sentenceWithoutChecksum)}`
}

describe('GNSS file replay projection', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    useNmea().clearData()
  })

  it('keeps the full trajectory while changing the selected replay epoch', () => {
    const nmea = useNmea()
    const samples = [
      ['123519.10', '4807.038', '01131.000'],
      ['123519.20', '4807.039', '01131.001'],
      ['123519.30', '4807.040', '01131.002'],
    ]

    for (const [index, [time, latitude, longitude]] of samples.entries()) {
      nmea.parseNmea(
        withChecksum(
          `$GPGGA,${time},${latitude},N,${longitude},E,${[1, 5, 4][index]},08,0.9,545.4,M,46.9,M,,`,
        ),
      )
    }

    nmea.rebuildDeviationFromPositionHistory()
    nmea.rebuildMapTrackFromPositionHistory()
    const deviation = nmea.deviationPoints.value
    const track = nmea.mapTrackPoints.value
    expect(deviation).toHaveLength(3)
    expect(track).toHaveLength(3)

    for (const [index, quality] of [
      [0, 1],
      [2, 4],
      [1, 5],
    ]) {
      nmea.applyTimelineEpoch(index)
      expect(useGnssStore().status.quality).toBe(quality)
      expect(nmea.deviationPoints.value).toBe(deviation)
      expect(nmea.mapTrackPoints.value).toBe(track)
    }
  })

  it('keeps distinct deviation epochs at a stationary location while coalescing map points', () => {
    const nmea = useNmea()
    for (const time of ['123519.10', '123519.20']) {
      nmea.parseNmea(
        withChecksum(`$GPGGA,${time},4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,`),
      )
    }

    nmea.rebuildDeviationFromPositionHistory()
    nmea.rebuildMapTrackFromPositionHistory()
    nmea.applyTimelineEpoch(0)

    expect(nmea.deviationPoints.value).toHaveLength(2)
    expect(nmea.mapTrackPoints.value).toHaveLength(1)
  })
})
