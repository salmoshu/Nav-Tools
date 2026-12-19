import { expect, describe, it, vi } from 'vitest'
import { EpochStatistics, EpochQualityCounts } from '@/core/deviation/EpochStatistics'
import { NumericEpochStore } from '@/core/gnss/NumericEpochStore'

describe('full-resolution deviation statistics', () => {
  it('preserves sample weights through the map budget and a 12-hour 10 Hz stream', () => {
    const data = new NumericEpochStore(['E', 'N', 'U', 'QUALITY'])
    const stats = new EpochStatistics()
    for (const size of [43199, 43200, 43201, 86400, 432000]) {
      for (let i = data.length; i < size; i++) {
        const t = i / 10
        const time =
          [Math.floor(t / 3600), Math.floor(t / 60) % 60, Math.floor(t) % 60]
            .map((x) => String(x).padStart(2, '0'))
            .join('') +
          '.' +
          (i % 10)
        const fixed = i % 10 !== 9
        data.append(time, [fixed ? 0 : 10, 0, fixed ? 0 : -10, fixed ? 4 : 1])
      }
      const { horizontal: h, vertical: v } = stats.read(data)
      const single = Math.floor(size / 10)
      expect(h!.count).toBe(size)
      expect(h!.qualityCounts.get(4)).toBe(size - single)
      expect(h!.aveE).toBeCloseTo((10 * single) / size, 10)
      expect(h!.rmsE).toBeCloseTo(Math.sqrt((100 * single) / size), 10)
      expect(v!.rmsU).toBeCloseTo(h!.rmsE, 10)
    }
    const read = vi.spyOn(data, 'getValue')
    data.append('120000.0', [4, 5, null, 5])
    expect(stats.read(data).horizontal!.count).toBe(432001)
    expect(read.mock.calls.length).toBeLessThanOrEqual(8)
  }, 30000)

  it('revisits a corrected tail, skips missing fixes and resets on a same-length replacement', () => {
    const data = new NumericEpochStore(['E', 'N', 'U', 'QUALITY'])
    const stats = new EpochStatistics()
    data.append('120000', [0, 0, 0, 4])
    data.append('120001', [null, null, null, 0])
    expect(stats.read(data).horizontal?.count).toBe(1)
    data.append('120001', [2, 4, null, 5], { replaceLast: true })
    expect(stats.read(data).horizontal?.aveE).toBe(1)
    data.clear()
    data.append('120000', [4, 5, 6, 4])
    data.append('120001', [4, 5, 6, 4])
    expect(stats.read(data).horizontal?.aveE).toBe(4)
    expect(stats.read(data).vertical?.aveU).toBe(6)
  })
})

it('incrementally counts satellite epochs including no-fix rows and revised tails', () => {
  const history = new NumericEpochStore(['QUALITY'])
  const counts = new EpochQualityCounts()
  for (let i = 0; i < 60; i++) history.append('1200' + String(i).padStart(2, '0'), [i % 10 ? 4 : 0])
  expect(counts.read(history)).toEqual(
    new Map([
      [0, 6],
      [4, 54],
    ]),
  )
  const read = vi.spyOn(history, 'getValue')
  history.append('120059', [5], { replaceLast: true })
  expect(counts.read(history)).toEqual(
    new Map([
      [0, 6],
      [4, 53],
      [5, 1],
    ]),
  )
  expect(read).toHaveBeenCalledTimes(1)
  history.clear()
  history.append('140000', [1])
  expect(counts.read(history)).toEqual(new Map([[1, 1]]))
})
