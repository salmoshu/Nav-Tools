import { describe, expect, it, vi } from 'vitest'
import { MainTrackIndex, createTrackViews } from '@/core/gnss/TrackIndexes'
import { TrackComparisonIndex, compareTracks, type TrackEpoch } from '@/core/gnss/DualTrack'
import { NumericEpochStore } from '@/core/gnss/NumericEpochStore'

function point(t: number): TrackEpoch {
  return {
    latitude: 31 + t * 1e-7,
    longitude: 121,
    height: t,
    quality: 4,
    timeMs: t,
    timeLabel: String(t),
  }
}

describe('incremental comparison', () => {
  it('matches the one-shot result during append, out-of-order input, missed epochs and reset', () => {
    const index = new TrackComparisonIndex()
    const views = createTrackViews()
    const reference = [0, 101, 1001, 2550, 2400, 4000].map(point)
    const other = [0, 200, 500].map(point)
    const main: TrackEpoch[] = []
    for (const time of [0, 100, 200, 500, 980, 2550, 2400, 4000]) {
      main.push(point(time))
      const comparison = index.compare(main, reference)!
      expect(comparison).toEqual(compareTracks(main, reference))
      expect(index.compare(main, other)!.trackA).toBe(comparison.trackA)
      expect(views.stats(comparison.trackA).horizontal()?.count).toBe(main.length)
      expect(views.points(comparison.trackA)).toHaveLength(main.length)
      expect(views.times(comparison.differences)).toEqual(
        comparison.differences.map((p) => p.timeMs),
      )
      expect(views.speeds(comparison.trackA)).toHaveLength(main.length)
    }
    expect(index.compare([], reference)!.differences).toEqual([])
  })
  it('backs up once on late UTC, handles changes to the last height and detects clear+refill', () => {
    const index = new MainTrackIndex()
    const store = new NumericEpochStore(
      ['LATITUDE', 'LONGITUDE', 'HEIGHT', 'UTC_TIME', 'QUALITY'],
      { valuePrecision: 'float64' },
    )
    function append(i: number, utc?: number, height = 15) {
      store.append(
        '00:00:00.' + String(i).padStart(3, '0'),
        { LATITUDE: 31, LONGITUDE: 121, HEIGHT: height, UTC_TIME: utc, QUALITY: 4 },
        { replaceLast: true },
      )
      return index.read(store, store)
    }
    const epoch = Date.UTC(2026, 0, 3)
    const first = append(0)
    const next = append(100)
    expect(next.epochs).toBe(first.epochs)
    expect(first.length).toBe(1)
    const dated = append(100, epoch + 100)
    expect(dated.first?.timeMs).toBe(epoch)
    expect(dated.epochs).not.toBe(next.epochs)
    expect(append(100, epoch + 100, 17).epochs.at(-1)?.height).toBe(17)
    store.clear()
    expect(append(0).first?.timeMs).toBe(0)
    store.clear()
    expect(append(0, undefined, 13).first?.height).toBe(13)
  })
  it('does constant work on the live tail and never counts a missing height as zero', () => {
    const store = new NumericEpochStore(['LATITUDE', 'LONGITUDE', 'HEIGHT', 'QUALITY'])
    const values = { LATITUDE: 31, LONGITUDE: 121, QUALITY: 4 }
    for (let i = 0; i < 10000; i++) store.append(new Date(i * 100).toISOString(), values)
    const index = new MainTrackIndex()
    const main = index.read(store, store)
    const get = vi.spyOn(store, 'getValue')
    store.append(new Date(1000000).toISOString(), values)
    const appended = index.read(store, store)
    expect(appended.epochs).toBe(main.epochs)
    expect(get.mock.calls.length).toBeLessThan(20)
    const projected = compareTracks(appended.epochs, [])!.trackA
    expect(createTrackViews().stats(projected).vertical()).toBeNull()
  })
})
