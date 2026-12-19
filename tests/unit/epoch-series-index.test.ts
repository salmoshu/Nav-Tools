import { describe, expect, it } from 'vitest'
import { EpochSeriesIndex } from '@/core/gnss/EpochSeriesIndex'
import { NumericEpochStore } from '@/core/gnss/NumericEpochStore'
import { SatelliteEpochStore } from '@/core/gnss/SatelliteEpochStore'

describe('按视口索引历元', () => {
  it('有符号位、跨块缺失、时间跳变和跨页极值都保留原始行号', () => {
    const length = 8192 + 64
    const values = new Float64Array(length)
    values.fill(1)
    values[31] = -12
    values[32] = 13
    values[63] = NaN
    values[8191] = 19
    values[8192] = -17
    const index = new EpochSeriesIndex(
      (i) => values[i],
      (i) => i === 8192,
    )
    expect(index.range(length, 32, 8190)).toEqual({ min: 1, max: 13 })
    expect(index.range(length, 63, 63)).toBeNull()
    expect(index.range(length, -12, length)).toEqual({ min: -17, max: 19 })
    expect(index.extract(length, 30, 33, 6)).toEqual({
      points: [30, 1, 31, -12, 32, 13, 33, 1],
      segments: [0, 4],
      lod: false,
    })
    expect(index.extract(length, 0, length - 1, 4)).toEqual({
      points: [0, 1, 8191, 19, 8192, -17, length - 1, 1],
      segments: [0, 1, 1, 1, 2, 2],
      lod: true,
    })
    expect(index.extract(length, 0, length - 1, 3).points).toEqual([0, 1, 8191, 19, length - 1, 1])
    expect(index.extract(length, 31, 8190, 2).segments).toEqual([0, 1, 1, 1])
  })

  it('空区间、相同极值和小预算下都以最早的有效点为准', () => {
    const index = new EpochSeriesIndex((i) =>
      i < 31 || i > 97 ? NaN : i === 32 || i === 34 ? -4 : i === 65 ? 4 : 0,
    )
    expect(index.extract(112, 0, 30, 1)).toEqual({ points: [], segments: [], lod: false })
    expect(index.extract(112, 0, 111, 1).points).toEqual([31, 0])
    expect(index.extract(112, 0, 111, 2).points).toEqual([31, 0, 97, 0])
    expect(index.extract(112, 0, 111, 3).points).toEqual([31, 0, 32, -4, 97, 0])
    expect(index.extract(112, 0, 111, 4).points).toEqual([31, 0, 32, -4, 65, 4, 97, 0])
  })

  it('补写填满一块的最后一行后及时更新范围，清空后可复用', () => {
    const store = new NumericEpochStore(['v'], { chunkSize: 7, valuePrecision: 'float64' })
    for (let i = 0; i < 32; i++) store.append('235959.00', [i])
    expect(store.getRange('v', 0, 31)).toEqual({ min: 0, max: 31 })
    store.append('235959.00', [null], { replaceLast: true })
    expect(store.getRange('v', 0, 31)).toEqual({ min: 0, max: 30 })
    store.append('235959.00', [-100.125], { replaceLast: true })
    store.append('000000.00', [45])
    expect(store.extractSeries('v', 0, 32, 4)).toEqual({
      points: [0, 0, 30, 30, 31, -100.125, 32, 45],
      segments: [0, 4],
      lod: true,
    })
    store.clear()
    for (let i = 0; i < 32; i++) store.append('000001.00', [4])
    expect(store.getRange('v', 0, 31)).toEqual({ min: 4, max: 4 })
  })

  it('卫星范围包含不完整记录，曲线仍保留断点', () => {
    const store = new SatelliteEpochStore({ chunkSize: 11 })
    const counts = { GPS: 1, GLONASS: 0, BEIDOU: 0, GALILEO: 0, QZSS: 0, OTHER: 0 }
    for (let i = 0; i < 64; i++)
      store.append({
        time: '12:00:00.00',
        key: String(i),
        counts,
        total: i === 31 ? 99 : 1,
        complete: i !== 31,
      })
    expect(store.indexBytes).toBe(0)
    expect(store.getRangeMax('TOTAL', 0, 63)).toBe(99)
    expect(store.getRangeMax('total', 32, 63)).toBe(1)
    expect(store.extractSeries('total', 0, 63, 2)).toEqual({
      points: [0, 1, 63, 1],
      segments: [0, 1, 1, 1],
      lod: true,
    })
    expect(store.indexBytes).toBeGreaterThan(0)
    store.clear()
    expect(store.indexBytes).toBe(0)
    expect(store.getRangeMax('TOTAL', 0, 0)).toBe(0)
  })

  it('只在访问处构建，追加后重绘十二小时总览不再读取每条记录', () => {
    let reads = 0
    const length = 432000
    const index = new EpochSeriesIndex((i) => {
      reads++
      return i === length ? 12345 : i % 32
    })
    expect(index.range(length, length - 40, length - 1)).toEqual({ min: 0, max: 31 })
    expect(reads).toBeLessThan(150)
    expect(index.extract(length, 0, length - 1, 2400).lod).toBe(true)
    reads = 0
    const result = index.extract(length + 1, 0, length, 2400)
    expect(result.points.slice(-2)).toEqual([length, 12345])
    expect(result.points.length).toBeLessThanOrEqual(4800)
    expect(reads).toBeLessThan(length / 4)
    expect(index.byteLength).toBeLessThan(length / 2)
  })
})
