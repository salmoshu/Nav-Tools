import { describe, expect, it } from 'vitest'
import { groupPointsByQuality } from '@/core/gnss/QualitySeries'

describe('GNSS quality time-series geometry', () => {
  it('keeps the first float marker out of the fixed series when the next epoch fixes', () => {
    const points = groupPointsByQuality(
      [0, 0, 1, 0.958, 2, 0.961, 3, 0.37],
      (index) => [5, 4, 4, 5][index],
    )

    expect(points.get(5)).toEqual([0, 0, 3, 0.37])
    expect(points.get(4)).toEqual([1, 0.958, 2, 0.961])
  })

  it('uses source epoch indices after downsampling and keeps isolated valid points', () => {
    const points = groupPointsByQuality([10, 0, 12, NaN, 18, 2], (index) => (index === 18 ? 5 : 4))
    expect(points.get(4)).toEqual([10, 0])
    expect(points.get(5)).toEqual([18, 2])
    expect(groupPointsByQuality([0, 0], () => 5).get(5)).toEqual([0, 0])
  })
})
