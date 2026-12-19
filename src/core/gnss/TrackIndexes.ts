import {
  readPrimaryTrackEpochs,
  projectedSpeed,
  type TrackEpoch,
  type TrackDifference,
  type EnuTrackEpoch,
  type TrackEpochHistory,
} from './DualTrack'
import { PositionStatistics } from '../deviation/EpochStatistics'
import { NumericEpochStore } from './NumericEpochStore'

/** Active only while references are attached. A late date or height can replace the last fix. */
export class MainTrackIndex {
  private source?: TrackEpochHistory
  private generation = -1
  private processed = 0
  private epochs: TrackEpoch[] = []
  private last?: TrackEpoch
  clear() {
    this.source = undefined
    this.epochs = []
    this.processed = 0
    this.last = undefined
  }
  read(map: NumericEpochStore, positions: TrackEpochHistory, status?: TrackEpochHistory) {
    if (map !== this.source || this.generation !== map.generation || map.length < this.processed)
      this.clear()
    if (this.processed) {
      const prev = readPrimaryTrackEpochs(
        map,
        positions,
        status,
        this.processed - 1,
        this.processed,
      )[0]
      const old = this.last
      if (
        prev?.timeMs !== old?.timeMs ||
        prev?.timeLabel !== old?.timeLabel ||
        prev?.latitude !== old?.latitude ||
        prev?.longitude !== old?.longitude ||
        prev?.height !== old?.height ||
        prev?.quality !== old?.quality
      )
        this.clear()
    }
    this.source = map
    this.generation = map.generation
    if (map.length > this.processed) {
      const incoming = readPrimaryTrackEpochs(map, positions, status, this.processed)
      if (!this.processed) this.epochs = incoming
      else for (const point of incoming) this.epochs.push(point)
      this.processed = map.length
      this.last = readPrimaryTrackEpochs(map, positions, status, this.processed - 1)[0]
    }
    return { epochs: this.epochs, length: this.epochs.length, first: this.epochs[0] }
  }
}

type Projected = EnuTrackEpoch | TrackDifference
type Derived<T> = { processed: number; value: T }

/** Retain derived sequences only for live tracks. No slices or full-array traversal on append. */
function derived<P, V>(
  init: () => V,
  append: (value: V, p: P, i: number, rows: readonly P[]) => void,
) {
  const cache = new WeakMap<readonly P[], Derived<V>>()
  return (rows: readonly P[]) => {
    let entry = cache.get(rows)
    if (!entry) {
      entry = { processed: 0, value: init() }
      cache.set(rows, entry)
    }
    for (; entry.processed < rows.length; entry.processed++)
      append(entry.value, rows[entry.processed], entry.processed, rows)
    return entry.value
  }
}
export function createTrackViews() {
  return {
    points: derived<Projected, [number, number, number][]>(
      () => [],
      (arr, p) => arr.push([p.east, p.north, p.quality]),
    ),
    times: derived<Projected, number[]>(
      () => [],
      (arr, p) => arr.push(p.timeMs),
    ),
    stats: derived<Projected, PositionStatistics>(
      () => new PositionStatistics(),
      (s, p) => s.add(p.east, p.north, 'height' in p && p.height === null ? null : p.up, p.quality),
    ),
    speeds: derived<EnuTrackEpoch, (number | null)[]>(
      () => [],
      (arr, _, i, rows) => arr.push(projectedSpeed(rows, i)),
    ),
    speedStore: derived<EnuTrackEpoch, NumericEpochStore>(
      () => new NumericEpochStore(['SPEED', 'QUALITY']),
      (s, p, i, rows) => {
        const speed = projectedSpeed(rows, i)
        if (speed !== null)
          s.append(new Date(p.timeMs).toISOString(), { SPEED: speed, QUALITY: p.quality })
      },
    ),
  }
}

/** RMC speeds can arrive one sentence after the matching GGA. Recheck the tail on every
 * update and restart only if the source, time reference or a sealed prefix changes. */
export class DifferenceMetricIndex {
  private source?: readonly TrackDifference[]
  private speeds?: NumericEpochStore
  private generation = -1
  private offset = 0
  private revision = 0
  private speedCount = 0
  private createStore() {
    return new NumericEpochStore(['E', 'N', 'U', 'SPEED', 'HORIZONTAL_ERROR', 'QUALITY'])
  }
  private store = this.createStore()

  read(
    points: readonly TrackDifference[],
    speeds: NumericEpochStore,
    offset: number,
    main: readonly (number | null)[],
    reference: readonly (number | null)[],
    tolerance: number,
  ) {
    const lateSpeed =
      this.speedCount < speeds.length &&
      this.store.length > 1 &&
      speeds.getTimestamp(this.speedCount) <=
        points[this.store.length - 2]?.timeMs + offset + tolerance
    if (
      points !== this.source ||
      speeds !== this.speeds ||
      this.generation !== speeds.generation ||
      offset !== this.offset ||
      this.store.length > points.length ||
      lateSpeed
    ) {
      this.store = this.createStore()
      this.source = points
      this.speeds = speeds
      this.generation = speeds.generation
      this.offset = offset
    }
    this.speedCount = speeds.length
    const start = this.store.length
    for (let i = Math.max(0, start - 1); i < points.length; i++) {
      const point = points[i]
      const target = point.timeMs + offset
      const index = speeds.length
        ? speeds.findNearestElapsedTime(target - speeds.getTimestamp(0))
        : -1
      const reported =
        index >= 0 && Math.abs(speeds.getTimestamp(index) - target) <= tolerance
          ? speeds.getValue('SPEED', index)
          : null
      const a = reported ?? main[point.mainIndex],
        b = reference[point.referenceIndex]
      this.store.append(
        new Date(point.timeMs).toISOString(),
        {
          E: point.east,
          N: point.north,
          U: point.up,
          QUALITY: point.quality,
          SPEED: a == null || b == null ? null : a - b,
          HORIZONTAL_ERROR: Math.hypot(point.east, point.north),
        },
        { replaceLast: i < start },
      )
    }
    return { store: this.store, revision: ++this.revision }
  }
}
