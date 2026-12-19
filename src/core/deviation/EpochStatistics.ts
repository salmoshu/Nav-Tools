import type { NumericEpochStore } from '../gnss/NumericEpochStore'
import type { DeviationStats, VerticalStats } from './DeviationStats'

class Moments {
  count = 0
  mean = 0
  m2 = 0
  sumSquares = 0

  add(value: number) {
    this.count++
    const delta = value - this.mean
    this.mean += delta / this.count
    this.m2 += delta * (value - this.mean)
    this.sumSquares += value * value
  }

  get std() {
    return Math.sqrt(Math.max(0, this.m2 / this.count))
  }
  get rms() {
    return Math.sqrt(this.sumSquares / this.count)
  }
}

export class PositionStatistics {
  private east = new Moments()
  private north = new Moments()
  private up = new Moments()
  private qualities = new Map<number, number>()

  add(e: number | null, n: number | null, u: number | null, quality: number | null) {
    if (e === null || n === null || !Number.isFinite(e) || !Number.isFinite(n)) return
    this.east.add(e)
    this.north.add(n)
    if (u !== null && Number.isFinite(u)) this.up.add(u)
    const key = quality ?? 0
    this.qualities.set(key, (this.qualities.get(key) ?? 0) + 1)
  }

  clone() {
    const copy = new PositionStatistics()
    Object.assign(copy.east, this.east)
    Object.assign(copy.north, this.north)
    Object.assign(copy.up, this.up)
    copy.qualities = new Map(this.qualities)
    return copy
  }

  horizontal(): DeviationStats | null {
    const { east, north } = this
    if (!east.count) return null
    return {
      count: east.count,
      aveE: east.mean,
      aveN: north.mean,
      stdE: east.std,
      stdN: north.std,
      rmsE: east.rms,
      rmsN: north.rms,
      rms2dDoubled: 2 * Math.hypot(east.rms, north.rms),
      qualityCounts: new Map(this.qualities),
    }
  }

  vertical(): VerticalStats | null {
    const { up } = this
    return up.count ? { aveU: up.mean, stdU: up.std, rmsU: up.rms } : null
  }
}

/** Only the tail epoch may be replaced, so cache its immutable prefix. */
export class EpochStatistics {
  private source?: NumericEpochStore
  private generation = -1
  private prefix = ''
  private processed = 0
  private totals = new PositionStatistics()

  read(history: NumericEpochStore, prefix = '') {
    if (
      this.source !== history ||
      this.generation !== history.generation ||
      this.prefix !== prefix ||
      history.length < this.processed
    ) {
      this.source = history
      this.generation = history.generation
      this.prefix = prefix
      this.processed = 0
      this.totals = new PositionStatistics()
    }
    const add = (stats: PositionStatistics, index: number) =>
      stats.add(
        history.getValue(prefix + 'E', index),
        history.getValue(prefix + 'N', index),
        history.getValue(prefix + 'U', index),
        history.getValue('QUALITY', index),
      )
    while (this.processed < history.length - 1) add(this.totals, this.processed++)
    const all = this.totals.clone()
    if (history.length) add(all, history.length - 1)
    return { horizontal: all.horizontal(), vertical: all.vertical() }
  }
}

/** Satellite-count histories include epochs without a fix. Count those as Q0. */
export class EpochQualityCounts {
  private source?: NumericEpochStore
  private generation = -1
  private processed = 0
  private counts = new Map<number, number>()
  read(store: NumericEpochStore) {
    if (
      this.source !== store ||
      this.generation !== store.generation ||
      this.processed >= store.length
    ) {
      this.source = store
      this.generation = store.generation
      this.processed = 0
      this.counts.clear()
    }
    const append = (counts: Map<number, number>, i: number) => {
      const q = store.getValue('QUALITY', i) ?? 0
      counts.set(q, (counts.get(q) ?? 0) + 1)
    }
    while (this.processed < store.length - 1) append(this.counts, this.processed++)
    const current = new Map(this.counts)
    if (store.length) append(current, store.length - 1)
    return current
  }
}
