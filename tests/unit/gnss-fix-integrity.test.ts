import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { useNmea } from '@/composables/gnss/useNmea'
import { createGnssSolverSession } from '@/composables/useGnssSolverSession'
import { calculateNmeaChecksum, NmeaStreamParser } from '@/core/data/NmeaStreamParser'
import { compareTracks, parseTrackFile, readPrimaryTrackEpochs } from '@/core/gnss/DualTrack'
import { NmeaRtkSolutionParser } from '@/core/gnsslib/RtkSolution'
import { useGnssStore } from '@/stores/gnss'

function line(body: string): string {
  const text = '$' + body
  return text + '*' + calculateNmeaChecksum(text)
}

const gga = (
  time: string,
  height: string | number = 15,
  quality = 4,
  lat = '3100.00000',
  geoid = 0,
) =>
  line(
    [
      'GNGGA',
      time,
      lat,
      'N',
      '12100.0000',
      'E',
      quality,
      12,
      '0.9',
      height,
      'M',
      geoid,
      'M',
      '',
      '',
    ].join(','),
  )
const rmc = (time: string, date = '230394') =>
  line(
    ['GNRMC', time, 'A', '3100.00000', 'N', '12100.0000', 'E', 0, 0, date, '', '', 'R'].join(','),
  )
const primary = () => {
  const receiver = useNmea()
  return readPrimaryTrackEpochs(
    receiver.mapPositionEpochHistory,
    receiver.positionEpochHistory.value,
    receiver.statusEpochHistory.value,
  )
}

beforeEach(() => {
  setActivePinia(createPinia())
  useNmea().clearData()
})

describe('fix integrity across GNSS entry points', () => {
  it('keeps failed, malformed and no-fix positions out of the origin and accepts height zero', () => {
    const receiver = useNmea()
    receiver.processRawData(
      [
        line('GNGGA,120000.00,0000.000,N,00000.000,E,0,00,9,0,M,0,M,,'),
        gga('120001', 100, 4, '3165.00000'),
        gga('120002', 0),
        gga('120003', 15),
        gga('120004', 99, 0),
      ].join('\n'),
    )
    expect(receiver.statusEpochHistory.value.length).toBe(5)
    expect(receiver.deviationPoints.value).toEqual([
      [0, 0, 4],
      [0, 0, 4],
    ])
    expect(primary().map((p) => p.height)).toEqual([0, 15])
    expect(receiver.positionEpochHistory.value.getValue('U', 1)).toBeCloseTo(15, 6)
    expect(useGnssStore().status.latitude).toBe('')
    expect(receiver.currentData.value.status).toBe('V')
    expect(receiver.currentData.value.enuE).toBeNull()
  })

  it('parses an entire batch, including midnight rounding and a non-position sentence', () => {
    const data = useNmea()
    const result = data.parseNmeaBatch([
      rmc('235959.9999'),
      gga('235959.9999', 0),
      gga('256199.00', 3),
      gga('000000.00', 5),
      gga('000001.000', 0, 0),
      line('GNVTG,0,T,,M,0.0,N,0,K,A'),
    ])
    expect(result.map((p) => p.altitude)).toEqual([0, 5])
    expect(primary().map((p) => p.timeMs)).toEqual([
      Date.UTC(1994, 2, 23, 23, 59, 59, 999),
      Date.UTC(1994, 2, 24),
    ])
    expect(data.currentGgaData.value.quality).toBe('0')
    expect(data.currentData.value.course).toBe(0)
    expect(data.getStatistics()).toEqual({
      totalRecords: 3,
      validPositions: 2,
      avgSatellites: 12,
      avgHdop: 0.9,
    })
    data.clearData()
    expect(data.getStatistics().totalRecords).toBe(0)
  })

  it('counts all GGA positions beyond the object history limit without counting missing fields as zero', () => {
    const receiver = useNmea()
    receiver.beginBulkImport()
    try {
      for (let start = 0; start < 43201; start += 500) {
        const rows = []
        for (let i = start; i < Math.min(start + 500, 43201); i++) {
          const time = new Date(i * 100).toISOString().slice(11, 23).replaceAll(':', '')
          rows.push(
            i === 0 ? line('GNGGA,' + time + ',3100.00,N,12100.00,E,4,,,,M,0,M,,') : gga(time),
          )
        }
        receiver.processRawData(rows.join('\n'))
      }
    } finally {
      receiver.endBulkImport()
    }
    const stats = receiver.getStatistics()
    expect(stats.totalRecords).toBe(43201)
    expect(stats.validPositions).toBe(43201)
    expect(stats.avgSatellites).toBe(12)
    expect(stats.avgHdop).toBeCloseTo(0.9, 8)
    expect(receiver.nmeaData.value.length).toBeLessThan(43201)
  }, 30000)

  it.each([rmc('235959', '290224'), line('GNZDA,235959,29,02,2024,00,00')])(
    'aligns the first fix when the receiver supplies a matching date after GGA (%s)',
    (date) => {
      const rows = [gga('235959'), date, gga('000000')]
      const receiver = useNmea()
      receiver.processRawData(rows.join('\r\n'))
      const expected = [Date.UTC(2024, 1, 29, 23, 59, 59), Date.UTC(2024, 2, 1)]
      expect(primary().map((p) => p.timeMs)).toEqual(expected)
      expect(parseTrackFile(rows.join('\r\n'))!.points.map((p) => p.timeMs)).toEqual(expected)
      const solver = new NmeaRtkSolutionParser()
      const solutions = rows.map((row) => solver.addLine(row)?.solution).filter(Boolean)
      expect(solutions.map((s) => s!.time)).toEqual([
        '2024/02/29 23:59:59.000',
        '2024/03/01 00:00:00.000',
      ])
      expect(solutions[0]?.raw).toBe(rows[0])
      const session = createGnssSolverSession()
      session.begin('late-day', 'post')
      session.append(rows.join('\r\n') + '\r\n')
      expect(session.display.signals?.satelliteCountEpochHistory.value.length).toBe(2)
    },
  )

  it('rejects impossible ZDA dates and drops pending solutions on reset', () => {
    const solver = new NmeaRtkSolutionParser()
    expect(solver.addLine(gga('235959'))).toBeNull()
    expect(solver.addLine(line('GNZDA,235959,29,02,2023,00,00'))).toBeNull()
    solver.reset()
    expect(solver.addLine(line('GNZDA,235959,29,02,2024,00,00'))).toBeNull()
  })

  it('uses the WGS84 tangent frame across imports and normalizes longitude at the antimeridian', () => {
    const receiver = useNmea()
    receiver.processRawData([gga('120000', 0), gga('120001', 0, 4, '3100.60000')].join('\n'))
    expect(receiver.positionEpochHistory.value.getValue('N', 1)).toBeCloseTo(1108.698, 2)
    receiver.clearData()
    receiver.processRawData(
      [
        line('GNGGA,120000,3100,N,17959.9999,E,4,08,1,1,M,0,M,,'),
        line('GNGGA,120001,3100,N,17959.9999,W,4,08,1,1,M,0,M,,'),
      ].join('\n'),
    )
    const east = receiver.positionEpochHistory.value.getValue('E', 1)!
    expect(east).toBeGreaterThan(0)
    expect(east).toBeLessThan(1)
  })

  it('matches a track to itself after missing coordinates, across midnight and with geoid separation', () => {
    const receiver = useNmea()
    const rows = [
      line('GNGGA,235958.00,,,,,0,00,9.9,,M,,M,,'),
      rmc('235959.00'),
      gga('235959.00', 15, 4, '3100.00000', 10),
      gga('000000.00', 17, 4, '3100.00000', 10),
      gga('000001.00', 0, 4, '3100.00000', 10),
    ]
    const text = rows.join('\r\n') + '\r\n'
    receiver.processRawData(text)
    const other = parseTrackFile(text)!.points
    const expected = [0, 1, 2].map((i) => Date.UTC(1994, 2, 23, 23, 59, 59 + i))
    expect(primary().map((p) => p.timeMs)).toEqual(expected)
    expect(primary().map((p) => p.height)).toEqual([25, 27, 10])
    expect(other.map((p) => p.height)).toEqual([25, 27, 10])
    expect(compareTracks(primary(), other)!.differences.map((p) => p.up)).toEqual([0, 0, 0])
    const parser = new NmeaRtkSolutionParser()
    const solver = rows.map((row) => parser.addLine(row)?.solution).filter(Boolean)
    expect(solver.map((s) => s!.time)).toEqual([
      '1994/03/23 23:59:59.000',
      '1994/03/24 00:00:00.000',
      '1994/03/24 00:00:01.000',
    ])
    expect(solver.map((s) => s!.height)).toEqual([25, 27, 10])
  })

  it('uses a late RMC date for the preceding GGA and coalesces alternate clock precision', () => {
    const text = [
      gga('235959.0'),
      gga('000000.0'),
      rmc('000000.000', '010100'),
      gga('000001.0'),
    ].join('\n')
    useNmea().processRawData(text)
    expect(primary().map((p) => p.timeMs)).toEqual(
      [-1, 0, 1].map((s) => Date.UTC(2000, 0, 1, 0, 0, s)),
    )
    expect(compareTracks(primary(), parseTrackFile(text)!.points)!.differences).toHaveLength(3)
  })

  it('recovers from partial frames and rejects broken times without losing the rest of the chunk', () => {
    const rows = [gga('120001'), gga('120002')]
    for (const prefix of ['$GNGGA,broken', '$GNGGA,broken\r\n', '$GNGGA,broken*0']) {
      const parser = new NmeaStreamParser()
      expect(parser.push(prefix + rows.join('\n'))).toEqual(rows)
    }
    const receiver = useNmea()
    receiver.processRawData(
      [gga('256199.00'), line('GNGST,996000,0,0,0,0,1,1,1'), ...rows].join('\n'),
    )
    expect(receiver.positionEpochHistory.value.length).toBe(2)
  })

  it('matches GGA and RTKLIB solution quality for PPP and dead reckoning', () => {
    const data =
      [
        line('GNRMC,010101.00,A,3100.000,N,12100.000,E,0,0,010124,,,A'),
        gga('010101.00', 0, 3),
        gga('010102.00', 0, 6),
      ].join('\r\n') + '\r\n'
    const receiver = useNmea()
    receiver.processRawData(data)
    const solver = createGnssSolverSession()
    solver.begin('test', 'post')
    solver.append(data)
    expect(primary().map((point) => point.quality)).toEqual([6, 9])
    expect(parseTrackFile(data)!.points.map((point) => point.quality)).toEqual([6, 9])
    expect(solver.display.data.deviationPoints.value.map((point: number[]) => point[2])).toEqual([
      6, 9,
    ])
  })

  it('keeps POS invalid positions out of all three paths and displays PPP and DR consistently', () => {
    const text =
      '% UTC latitude(deg) longitude(deg) height(m) Q ns\n' +
      [0, 6, 7]
        .map(
          (q, i) =>
            '2024/01/01 00:00:0' + i + '.000 ' + (i === 0 ? 10 : 31) + ' 121 0 ' + q + ' 12\n',
        )
        .join('')
    const receiver = useNmea()
    receiver.processRtkLibPosData(text)
    const solver = createGnssSolverSession()
    solver.begin('test', 'post')
    solver.append(text)
    expect(receiver.deviationPoints.value).toEqual(solver.display.data.deviationPoints.value)
    expect(primary().map((p) => p.quality)).toEqual([6, 9])
    expect(parseTrackFile(text)!.points.map((p) => p.quality)).toEqual([6, 9])
  })
})
