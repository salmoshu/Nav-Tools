import { describe, expect, it, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useNmea } from '@/composables/gnss/useNmea'
import { useGnssStore } from '@/stores/gnss'
import { calculateNmeaChecksum } from '@/core/data/NmeaStreamParser'

function withChecksum(sentenceWithoutChecksum: string): string {
  return `${sentenceWithoutChecksum}*${calculateNmeaChecksum(sentenceWithoutChecksum)}`
}

describe('NMEA GNSS status extraction', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    useNmea().clearData()
  })

  it.each(['GGA', 'RMC', 'RTKLIB'] as const)(
    'preserves precise %s coordinates in current status and replay epochs',
    (format) => {
      const nmea = useNmea()
      const store = useGnssStore()
      if (format === 'RTKLIB') {
        nmea.processRtkLibPosData(
          [
            '% GPST latitude(deg) longitude(deg) height(m) Q ns sdn(m) sde(m) sdu(m)',
            '2024/04/26 03:21:26.000 39.980744192 116.476662780 63.7868 1 37 0.01 0.01 0.01',
            '2024/04/26 03:21:27.000 39.980744292 116.476662880 63.7868 1 37 0.01 0.01 0.01',
            '',
          ].join('\n'),
        )
      } else {
        const sentences = [
          ['123519.00', '4807.038000', '01131.000000'],
          ['123519.10', '4807.038006', '01131.000006'],
        ].map(([time, latitude, longitude]) =>
          withChecksum(
            format === 'GGA'
              ? `$GPGGA,${time},${latitude},N,${longitude},E,4,18,0.9,545.4,M,46.9,M,,`
              : `$GPRMC,${time},A,${latitude},N,${longitude},E,0.0,0.0,230394,,,R`,
          ),
        )
        nmea.processRawData(sentences.join('\r\n') + '\r\n')
      }
      const points = nmea.mapTrackPoints.value
      expect(points).toHaveLength(2)
      expect(nmea.statusEpochHistory.value.length).toBe(2)
      expect(store.status.longitude).toBe(points[1][0])
      expect(store.status.latitude).toBe(points[1][1])
      expect(nmea.statusEpochHistory.value.getValue('LONGITUDE', 1)).toBe(points[1][0])
      expect(nmea.statusEpochHistory.value.getValue('LATITUDE', 1)).toBe(points[1][1])
      for (const index of [0, 1]) {
        nmea.applyStatusEpoch(index)
        expect(store.status.longitude).toBe(points[index][0])
        expect(store.status.latitude).toBe(points[index][1])
      }
    },
  )

  it('extracts velocity from RMC and visible satellites from GSV', () => {
    const { processRawData } = useNmea()
    const store = useGnssStore()

    const gga = withChecksum('$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,')
    const rmc = withChecksum('$GPRMC,123519,A,4807.038,N,01131.000,E,022.4,084.4,230394,003.1,W')
    const gsv = withChecksum('$GPGSV,2,1,08,01,40,083,46,02,17,308,41,03,18,099,44,04,12,250,32')

    processRawData(`${gga}\n${rmc}\n${gsv}\n`)

    expect(store.status.velocity).toBe((22.4 * 1.852).toFixed(2))
    expect(store.status.satsVisible).toBe('08')
    expect(store.status.satsUsed).toBe('08')
  })

  it('imports RTKLIB LLH solution rows into the shared GNSS histories', () => {
    const { processRtkLibPosData, positionEpochHistory, statusEpochHistory, mapTrackPoints } =
      useNmea()
    const store = useGnssStore()
    const header =
      '%  GPST                  latitude(deg) longitude(deg)  height(m)   Q  ns   sdn(m)   sde(m)   sdu(m)  sdne(m)  sdeu(m)  sdun(m) age(s)  ratio\n'
    const rows = [
      '2024/04/26 03:21:26.000 39.980744192 116.476662780 63.7868 5 37 1.6 1.5 3.9 0.2 -0.1 -1.8 0.00 0.0',
      '2024/04/26 03:21:27.000 39.980743612 116.476662862 63.8267 1 37 1.6 1.5 3.9 0.2 -0.1 -1.8 0.00 3.5',
    ]

    processRtkLibPosData(header + rows.join('\n') + '\n')

    expect(positionEpochHistory.value.length).toBe(2)
    expect(statusEpochHistory.value.length).toBe(2)
    expect(mapTrackPoints.value).toHaveLength(2)
    expect(store.status.quality).toBe(4)
    expect(store.status.satsUsed).toBe('37')
    expect(store.status.latitude).toBeCloseTo(39.980744, 6)
  })

  it('extracts 2D/3D accuracy from GST', () => {
    const { processRawData } = useNmea()
    const store = useGnssStore()

    const gst = withChecksum('$GPGST,123519,0.023,0.012,0.011,123.4,0.021,0.018,0.031')
    processRawData(`${gst}\n`)

    expect(store.status.twoDAcc).toBe('0.03')
    expect(store.status.threeDAcc).toBe('0.04')
  })

  it('does not overwrite GSA/GSV derived fields with Invalid on every GGA', () => {
    const { processRawData } = useNmea()
    const store = useGnssStore()

    const gsa = withChecksum('$GPGSA,A,3,04,05,,09,12,,,24,,,,,2.5,1.3,2.1')
    const gsv = withChecksum('$GPGSV,2,1,08,01,40,083,46,02,17,308,41,03,18,099,44,04,12,250,32')
    const gga = withChecksum('$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,')

    processRawData(`${gsa}\n${gsv}\n${gga}\n`)

    expect(store.status.PDOP).toBe('2.5')
    expect(store.status.satsVisible).toBe('08')
  })

  it('preserves fractional GGA seconds in current data and GNSS status', () => {
    const { currentData, parseNmea } = useNmea()
    const store = useGnssStore()
    const rmc = withChecksum('$GPRMC,123519.00,A,4807.038,N,01131.000,E,0.0,0.0,230394,003.1,W')
    const gga30 = withChecksum('$GPGGA,123519.30,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,')
    const gga40 = withChecksum('$GPGGA,123519.40,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,')

    parseNmea(rmc)
    parseNmea(gga30)
    expect(currentData.value.time).toMatch(/12:35:19\.300$/)
    expect(store.status.utcTime).toMatch(/12:35:19\.300$/)

    parseNmea(gga40)
    expect(currentData.value.time).toMatch(/12:35:19\.400$/)
    expect(store.status.utcTime).toMatch(/12:35:19\.400$/)
  })

  it('records 10 Hz position and speed histories and coalesces matching VTG speed', () => {
    const { parseNmea, positionEpochHistory, speedEpochHistory } = useNmea()
    const rmc30 = withChecksum('$GPRMC,123519.30,A,4807.038,N,01131.000,E,10.0,0.0,230394,003.1,W')
    const gga30 = withChecksum('$GPGGA,123519.30,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,')
    const vtg30 = withChecksum('$GPVTG,0.0,T,,M,0.0,N,12.3,K,A')
    const rmc40 = withChecksum('$GPRMC,123519.40,A,4807.039,N,01131.001,E,20.0,0.0,230394,003.1,W')
    const gga40 = withChecksum('$GPGGA,123519.40,4807.039,N,01131.001,E,1,08,0.9,546.4,M,46.9,M,,')

    ;[rmc30, gga30, vtg30, rmc40, gga40].forEach(parseNmea)

    expect(positionEpochHistory.value.length).toBe(2)
    expect(positionEpochHistory.value.getValue('U', 0)).toBeCloseTo(0)
    expect(positionEpochHistory.value.getValue('U', 1)).toBeCloseTo(1)
    expect(speedEpochHistory.value.length).toBe(2)
    expect(speedEpochHistory.value.getValue('SPEED', 0)).toBeCloseTo(12.3)
    expect(speedEpochHistory.value.getValue('SPEED', 1)).toBeCloseTo(20 * 1.852)
    expect(speedEpochHistory.value.formatTime(1)).toBe('12:35:19.400')
  })

  it('records one status snapshot per 10 Hz epoch and restores a selected epoch', () => {
    const { parseNmea, statusEpochHistory, applyStatusEpoch, clearData } = useNmea()
    const store = useGnssStore()
    const rmc30 = withChecksum('$GPRMC,123519.30,A,4807.038,N,01131.000,E,10.0,0.0,230394,003.1,W')
    const gga30 = withChecksum('$GPGGA,123519.30,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,')
    const rmc40 = withChecksum('$GPRMC,123519.40,A,4807.039,N,01131.001,E,20.0,0.0,230394,003.1,W')
    const gga40 = withChecksum('$GPGGA,123519.40,4807.039,N,01131.001,E,1,09,0.8,546.4,M,46.9,M,,')

    ;[rmc30, gga30, rmc40, gga40].forEach(parseNmea)

    expect(statusEpochHistory.value.length).toBe(2)
    expect(statusEpochHistory.value.duration).toBe(100)

    applyStatusEpoch(0)
    expect(store.status.utcTime).toBe('1994/03/23 12:35:19.300')
    expect(store.status.velocity).toBe((10 * 1.852).toFixed(2))
    expect(store.status.satsUsed).toBe('8')

    applyStatusEpoch(1)
    expect(store.status.utcTime).toBe('1994/03/23 12:35:19.400')
    expect(store.status.velocity).toBe((20 * 1.852).toFixed(2))
    expect(store.status.satsUsed).toBe('9')

    clearData()
    expect(statusEpochHistory.value.length).toBe(0)
    expect(store.status.utcTime).toBe('')
    expect(store.status.longitude).toBe('')
  })

  it('coalesces matching RMC and GGA map positions with GGA solution quality', () => {
    const { parseNmea, mapTrackPoints, speedEpochHistory, rebuildMapTrackFromPositionHistory } =
      useNmea()
    const store = useGnssStore()
    const rmc30 = withChecksum(
      '$GPRMC,091214.30,A,3110.7353943,N,12124.3158362,E,1.26,0.00,030723,0.0,E,R,V',
    )
    const gga30 = withChecksum(
      '$GPGGA,091214.30,3110.7353943,N,12124.3158362,E,5,15,1.0,5.754,M,10.841,M,0.2,0000',
    )
    const gga40 = withChecksum(
      '$GPGGA,091214.40,3110.7354639,N,12124.3157707,E,4,15,1.0,5.751,M,10.841,M,0.3,0000',
    )
    const rmc40 = withChecksum(
      '$GPRMC,091214.40,A,3110.7354639,N,12124.3157707,E,1.20,0.00,030723,0.0,E,R,V',
    )

    parseNmea(rmc30)
    parseNmea(gga30)
    parseNmea(gga40)
    parseNmea(rmc40)

    expect(mapTrackPoints.value).toHaveLength(2)
    expect(mapTrackPoints.value.map((point) => point[2])).toEqual([5, 4])
    expect(speedEpochHistory.value.getValue('QUALITY', 0)).toBe(5)
    expect(speedEpochHistory.value.getValue('QUALITY', 1)).toBe(4)
    expect(store.status.quality).toBe(4)

    rebuildMapTrackFromPositionHistory()
    expect(mapTrackPoints.value).toHaveLength(2)
    expect(mapTrackPoints.value.map((point) => point[2])).toEqual([5, 4])
  })

  it('keeps RMC-only map tracks and maps their mode to the shared solution quality', () => {
    const { parseNmea, mapTrackPoints } = useNmea()
    const store = useGnssStore()
    const rmc = withChecksum(
      '$GPRMC,091214.30,A,3110.7353943,N,12124.3158362,E,1.26,0.00,030723,0.0,E,R,V',
    )

    parseNmea(rmc)

    expect(mapTrackPoints.value).toHaveLength(1)
    expect(mapTrackPoints.value[0][0]).toBeCloseTo(121 + 24.3158362 / 60, 10)
    expect(mapTrackPoints.value[0][1]).toBeCloseTo(31 + 10.7353943 / 60, 10)
    expect(mapTrackPoints.value[0][2]).toBe(4)
    expect(store.status.quality).toBe(4)
  })

  it('builds a bounded map overview from full-precision position history', () => {
    const { processRawData, mapTrackPoints, rebuildMapTrackFromPositionHistory } = useNmea()
    const lines = Array.from({ length: 10 }, (_, index) =>
      withChecksum(
        `$GPGGA,12000${index}.0,4807.${String(38000 + index).padStart(5, '0')},N,01131.${String(index).padStart(5, '0')},E,1,08,0.9,545.4,M,46.9,M,,`,
      ),
    )
    processRawData(`${lines.join('\n')}\n`)
    rebuildMapTrackFromPositionHistory(3)

    expect(mapTrackPoints.value).toHaveLength(3)
    expect(mapTrackPoints.value[0][0]).toBeCloseTo(11 + 31 / 60, 10)
    expect(mapTrackPoints.value[0][1]).toBeCloseTo(48 + 7.38 / 60, 10)
    expect(mapTrackPoints.value.at(-1)?.[0]).toBeCloseTo(11 + 31.00009 / 60, 10)
    expect(mapTrackPoints.value.at(-1)?.[1]).toBeCloseTo(48 + 7.38009 / 60, 10)
  })

  it('builds an extrema-preserving deviation overview spanning the complete position history', () => {
    const { positionEpochHistory, deviationPoints, rebuildDeviationFromPositionHistory } = useNmea()
    for (let index = 0; index < 10; index += 1) {
      positionEpochHistory.value.append(`12000${index}.0`, {
        E: index === 3 ? 100 : index,
        N: index === 7 ? -50 : index,
        U: 0,
        QUALITY: 4,
      })
    }

    rebuildDeviationFromPositionHistory(6)

    expect(deviationPoints.value.length).toBeLessThanOrEqual(6)
    expect(deviationPoints.value[0]).toEqual([0, 0, 4])
    expect(deviationPoints.value.at(-1)).toEqual([9, 9, 4])
    expect(deviationPoints.value.some(([east]) => east === 100)).toBe(true)
    expect(deviationPoints.value.some(([, north]) => north === -50)).toBe(true)
  })

  it('retains all epochs from a bulk non-playback import before view-level LOD', () => {
    const nmea = useNmea()
    const lines = Array.from({ length: 600 }, (_, index) => {
      const totalTenths = index
      const seconds = Math.floor(totalTenths / 10)
      const hh = 12 + Math.floor(seconds / 3600)
      const mm = Math.floor(seconds / 60) % 60
      const ss = seconds % 60
      const tenth = totalTenths % 10
      const time = `${String(hh).padStart(2, '0')}${String(mm).padStart(2, '0')}${String(ss).padStart(2, '0')}.${tenth}`
      const latitude = (4807.038 + index * 0.00001).toFixed(5)
      const longitude = (1131 + index * 0.00001).toFixed(5)
      return withChecksum(`$GPGGA,${time},${latitude},N,0${longitude},E,4,12,0.8,545.4,M,46.9,M,,`)
    })

    nmea.beginBulkImport()
    nmea.processRawData(`${lines.join('\n')}\n`)
    nmea.rebuildMapTrackFromPositionHistory()
    nmea.rebuildDeviationFromPositionHistory()
    nmea.endBulkImport()

    expect(nmea.positionEpochHistory.value.length).toBe(600)
    expect(nmea.statusEpochHistory.value.length).toBe(600)
    expect(nmea.deviationPoints.value.length).toBe(600)
    expect(nmea.mapTrackPoints.value.length).toBe(600)
  })

  it('uses RTKLIB POS ns values for the no-GSV satellite-count fallback', () => {
    const nmea = useNmea()
    nmea.processRtkLibPosData(
      [
        '% GPST latitude(deg) longitude(deg) height(m) Q ns sdn(m) sde(m) sdu(m)',
        '2024/04/26 03:21:26.000 39.980744192 116.476662780 63.7868 1 37 0.01 0.01 0.01',
        '2024/04/26 03:21:27.000 39.980744292 116.476662880 63.7868 1 29 0.01 0.01 0.01',
        '',
      ].join('\n'),
    )

    expect(nmea.hasGsvData.value).toBe(false)
    expect(nmea.satelliteCountSource.value).toBe('rtklib-pos')
    expect(nmea.satelliteCountEpochHistory.value.length).toBe(2)
    expect(nmea.satelliteCountEpochHistory.value.getValue('SATS_USED', 0)).toBe(37)
    expect(nmea.satelliteCountEpochHistory.value.getValue('SATS_USED', 1)).toBe(29)
    expect(nmea.satelliteCountEpochHistory.value.getValue('QUALITY', 0)).toBe(4)
    expect(nmea.satelliteCountEpochHistory.value.getValue('QUALITY', 1)).toBe(4)
    expect(nmea.satelliteEpochHistory.value.length).toBe(0)
  })

  it('records GGA satellites-used totals and switches back to GSV when it arrives', () => {
    const nmea = useNmea()
    const firstGga = withChecksum(
      '$GPGGA,091214.30,3110.7353943,N,12124.3158362,E,5,05,1.0,5.754,M,10.841,M,0.2,0000',
    )
    nmea.processRawData(`${firstGga}\n`)

    expect(nmea.hasGsvData.value).toBe(false)
    expect(nmea.satelliteCountEpochHistory.value.length).toBe(1)
    expect(nmea.satelliteCountEpochHistory.value.getValue('SATS_USED', 0)).toBe(5)
    expect(nmea.satelliteCountEpochHistory.value.getValue('QUALITY', 0)).toBe(5)

    const gsv = withChecksum('$GPGSV,1,1,01,07,30,180,38')
    const secondGga = withChecksum(
      '$GPGGA,091214.40,3110.7354639,N,12124.3157707,E,5,03,1.0,5.751,M,10.841,M,0.3,0000',
    )
    nmea.processRawData(`${gsv}\n${secondGga}\n`)

    expect(nmea.hasGsvData.value).toBe(true)
    expect(nmea.satelliteCountEpochHistory.value.getValue('SATS_USED', 1)).toBe(3)
    expect(nmea.satelliteEpochHistory.value.getSample(1)).toMatchObject({
      total: 1,
      complete: true,
    })

    nmea.clearSatelliteCountHistory()
    expect(nmea.satelliteCountEpochHistory.value.length).toBe(0)
    expect(nmea.hasGsvData.value).toBe(true)
    nmea.clearData()
    expect(nmea.hasGsvData.value).toBe(false)
  })

  it('counts and labels QZSS independently across dedicated and mixed GSV messages', () => {
    const nmea = useNmea()
    const sentences = [
      '$GPGSV,1,1,02,03,40,083,46,195,35,120,39,1',
      '$GQGSV,1,1,02,03,35,120,40,10,24,309,38,0',
      '$GNGSV,1,1,01,194,21,222,43',
      '$GPGGA,091214.30,3110.7353943,N,12124.3158362,E,4,04,1.0,5.754,M,10.841,M,,',
    ]
    nmea.processRawData(sentences.map(withChecksum).join('\r\n') + '\r\n')

    expect(nmea.satelliteEpochHistory.value.getSample(0)).toMatchObject({
      counts: { GPS: 1, QZSS: 3 },
      total: 4,
      complete: true,
    })
    expect(nmea.satelliteSnrData.value).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ prn: 3, constellation: 'GPS' }),
        expect.objectContaining({ prn: 3, constellation: 'QZSS', snr: 40 }),
        expect.objectContaining({ prn: 10, constellation: 'QZSS', snr: 38 }),
        expect.objectContaining({ prn: 2, constellation: 'QZSS', snr: 43 }),
      ]),
    )
    expect(useGnssStore().status.satsVisible).toBe('4')
  })

  it('records every fractional-second GGA epoch from complete GSV cycles', () => {
    const { processRawData, satelliteEpochHistory } = useNmea()
    const lines = [
      withChecksum('$GPGSV,2,1,05,01,40,083,46,02,17,308,41,03,18,099,44,04,12,250,32'),
      withChecksum('$GPGSV,2,2,05,05,30,180,38'),
      withChecksum('$GAGSV,1,1,02,08,38,253,40,15,71,293,42'),
      withChecksum(
        '$GPGGA,091214.30,3110.7353943,N,12124.3158362,E,5,05,1.0,5.754,M,10.841,M,0.2,0000',
      ),
      withChecksum('$GPGSV,1,1,01,01,40,083,46'),
      withChecksum(
        '$GPGGA,091214.40,3110.7354639,N,12124.3157707,E,5,01,1.0,5.751,M,10.841,M,0.3,0000',
      ),
    ]

    processRawData(`${lines.join('\n')}\n`)

    expect(satelliteEpochHistory.value.length).toBe(2)
    expect(satelliteEpochHistory.value.getSample(0)).toMatchObject({
      time: '09:12:14.300',
      total: 7,
      complete: true,
    })
    expect(satelliteEpochHistory.value.getSample(0).counts).toMatchObject({
      GPS: 5,
      GALILEO: 2,
    })
    expect(satelliteEpochHistory.value.getSample(1)).toMatchObject({
      time: '09:12:14.400',
      total: 1,
      complete: true,
    })
  })

  it('restores satellite details for the time selected by the file timeline', () => {
    const nmea = useNmea()
    const lines = [
      withChecksum('$GPGSV,1,1,01,01,40,083,46'),
      withChecksum(
        '$GPGGA,091214.30,3110.7353943,N,12124.3158362,E,5,01,1.0,5.754,M,10.841,M,0.2,0000',
      ),
      withChecksum('$GPGSV,1,1,01,07,30,180,38'),
      withChecksum(
        '$GPGGA,091214.40,3110.7354639,N,12124.3157707,E,5,01,1.0,5.751,M,10.841,M,0.3,0000',
      ),
    ]

    nmea.processRawData(`${lines.join('\n')}\n`)
    expect(nmea.satelliteDetailEpochHistory.length).toBe(2)

    nmea.applyTimelineEpoch(0)
    expect(nmea.satelliteSnrData.value.map((item) => item.prn)).toEqual(['1'])

    nmea.applyTimelineEpoch(1)
    expect(nmea.satelliteSnrData.value.map((item) => item.prn)).toEqual(['7'])
  })

  it('keeps NMEA signal IDs and their C/N₀ through history and counts each satellite once', () => {
    const nmea = useNmea()
    const gga = (time: string) =>
      `$GPGGA,${time},3110.7353943,N,12124.3158362,E,1,01,1.0,5.754,M,10.841,M,,`
    nmea.processRawData(
      [
        '$GPGSV,1,1,01,05,45,120,41,1',
        '$GPGSV,1,1,01,05,,,50,4',
        gga('091214'),
        '$GPGSV,1,1,01,05,46,122,49,4',
        gga('091215'),
      ]
        .map(withChecksum)
        .join('\n') + '\n',
    )

    expect(nmea.satelliteEpochHistory.value.getSample(0).total).toBe(1)
    expect(nmea.satelliteSnrData.value[0].signals?.map(({ id }) => id)).toEqual(['nmea:4'])
    nmea.applyTimelineEpoch(0)
    const [satellite] = nmea.satelliteSnrData.value
    expect(satellite).toMatchObject({ elevation: 45, azimuth: 120, snr: 50 })
    expect(satellite.signals?.map(({ band, snr }) => [band, snr])).toEqual([
      ['L1', 41],
      ['L2', 50],
    ])
    expect(nmea.snrHistory.value.getSeries('GPS-5/nmea:1').map(({ snr }) => snr)).toEqual([
      41,
      null,
    ])
    expect(nmea.snrHistory.value.getSeries('GPS-5/nmea:4').map(({ snr }) => snr)).toEqual([50, 49])
  })

  it('aligns satellite snapshots when the first GGA follows midnight and the first RMC precedes it', () => {
    const nmea = useNmea()
    nmea.processRawData(
      [
        withChecksum('$GPRMC,235959.00,A,3100.0000,N,12100.0000,E,0,0,300724,,,A'),
        withChecksum('$GPGSV,1,1,01,07,30,180,38'),
        withChecksum('$GPGGA,000000.00,3100.0000,N,12100.0000,E,5,01,1.0,10.0,M,20.0,M,,'),
        withChecksum('$GPGSV,1,1,01,12,40,083,46'),
        withChecksum('$GPGGA,000001.00,3100.0001,N,12100.0001,E,4,01,1.0,10.0,M,20.0,M,,'),
      ].join('\n') + '\n',
    )
    nmea.applyTimelineEpoch(1)
    expect(nmea.satelliteSnrData.value.map((item) => item.prn)).toEqual(['7'])
    nmea.applyTimelineEpoch(2)
    expect(nmea.satelliteSnrData.value.map((item) => item.prn)).toEqual(['12'])
  })

  it('creates the same epoch history regardless of input chunking', () => {
    const nmea = useNmea()
    const lines = [
      withChecksum('$GPGSV,1,1,02,01,40,083,46,02,17,308,41'),
      withChecksum(
        '$GPGGA,091214.30,3110.7353943,N,12124.3158362,E,5,02,1.0,5.754,M,10.841,M,0.2,0000',
      ),
      withChecksum('$GPGSV,1,1,01,01,40,083,46'),
      withChecksum(
        '$GPGGA,091214.40,3110.7354639,N,12124.3157707,E,5,01,1.0,5.751,M,10.841,M,0.3,0000',
      ),
    ]

    nmea.processRawData(`${lines.join('\n')}\n`)
    const batched = Array.from({ length: nmea.satelliteEpochHistory.value.length }, (_, index) =>
      nmea.satelliteEpochHistory.value.getSample(index),
    )

    nmea.clearData()
    for (const line of lines) nmea.processRawData(`${line}\n`)

    const streamed = Array.from({ length: nmea.satelliteEpochHistory.value.length }, (_, index) =>
      nmea.satelliteEpochHistory.value.getSample(index),
    )
    expect(streamed).toEqual(batched)
  })
})

describe('NMEA stream with leading empty sentences', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    useNmea().clearData()
  })

  it('keeps the ENU origin free when the stream starts with empty GGA sentences', () => {
    // rs-2.txt 实测形态：设备未定位阶段先输出字段全逗号的空句，
    // 修复前空句把 ENU 原点 firstLLh 钉成 null 且永不重建，
    // 其后所有有效历元被空值检查整批丢弃——偏差图/地图轨迹全空
    const { processRawData, deviationPoints } = useNmea()
    const emptyRmc = '$GNRMC,,,,,,,,,,,,,*79'
    const emptyGga = '$GNGGA,,,,,,,,,,,,,,*48'
    const gga1 =
      '$GNGGA,094909.00,3110.8988045,N,12124.2665330,E,1,12,1.0,32.301,M,10.836,M,1.0,0000*6D'
    const gga2 =
      '$GNGGA,094910.00,3110.8909802,N,12124.2633877,E,5,17,1.0,30.045,M,10.836,M,1.0,0000*6C'

    processRawData(`${emptyRmc}\n${emptyGga}\n${emptyRmc}\n${emptyGga}\n${gga1}\n${gga2}\n`)

    // 两条有效历元全部入库，原点 = 首个有效历元（gga1 偏差为 0,0）
    expect(deviationPoints.value.length).toBe(2)
    expect(deviationPoints.value[0][0]).toBe(0)
    expect(deviationPoints.value[0][1]).toBe(0)
    expect(deviationPoints.value[0][2]).toBe(1)
    // gga2 相对原点的 ENU 偏移为非零有限值
    const [east, north, quality] = deviationPoints.value[1]
    expect(quality).toBe(5)
    expect(Number.isFinite(east) && Number.isFinite(north)).toBe(true)
    expect(east !== 0 || north !== 0).toBe(true)
  })
})
