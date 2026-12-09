export interface MetricOverlaySample {
  timeMs: number
  value: number | null
  quality: number
}

export interface MetricOverlayGeometry {
  points: number[]
  segments: number[]
}

export interface MetricOverlayProjection {
  line: MetricOverlayGeometry
  pointsByQuality: Map<number, number[]>
  range: { min: number; max: number } | null
}

/** 在有序时间戳中查找最近项；空序列或无效时间返回 -1。 */
export function findNearestTimeIndex(
  times: ArrayLike<number>,
  timeMs: number,
  toleranceMs = Infinity,
): number {
  if (times.length === 0 || !Number.isFinite(timeMs)) return -1
  let low = 0
  let high = times.length - 1
  while (low < high) {
    const middle = (low + high) >> 1
    if (times[middle] < timeMs) low = middle + 1
    else high = middle
  }
  const previous = Math.max(0, low - 1)
  const index = Math.abs(times[low] - timeMs) < Math.abs(times[previous] - timeMs) ? low : previous
  return Math.abs(times[index] - timeMs) <= toleranceMs ? index : -1
}

/** 参考序列已按 timeMs 排序时，以二分查找取得同历元的最近样本。 */
export function findNearestMetricOverlaySample(
  samples: readonly MetricOverlaySample[],
  timeMs: number,
  toleranceMs = Infinity,
): { sample: MetricOverlaySample; index: number } | null {
  if (samples.length === 0 || !Number.isFinite(timeMs)) return null
  let low = 0
  let high = samples.length - 1
  while (low < high) {
    const middle = (low + high) >> 1
    if (samples[middle].timeMs < timeMs) low = middle + 1
    else high = middle
  }
  const previous = Math.max(0, low - 1)
  const index =
    Math.abs(samples[low].timeMs - timeMs) < Math.abs(samples[previous].timeMs - timeMs)
      ? low
      : previous
  const sample = samples[index]
  return Math.abs(sample.timeMs - timeMs) <= toleranceMs ? { sample, index } : null
}

export function fractionalEpochIndex(times: ArrayLike<number>, timeMs: number): number | null {
  if (times.length === 0) return null
  if (times.length === 1) return 0

  const interval = (left: number, right: number): number => {
    const span = times[right] - times[left]
    return left + (span === 0 ? 0 : (timeMs - times[left]) / span)
  }
  if (timeMs < times[0]) return interval(0, 1)
  if (timeMs >= times[times.length - 1]) return interval(times.length - 2, times.length - 1)

  let low = 0
  let high = times.length - 1
  while (high - low > 1) {
    const middle = (low + high) >> 1
    if (times[middle] <= timeMs) low = middle
    else high = middle
  }
  return interval(low, high)
}

/**
 * Project samples onto the primary epoch-index axis without assuming equal sampling rates.
 * The line joins chronological neighbours and the markers retain their individual qualities.
 */
export function projectMetricOverlay(
  primaryTimes: ArrayLike<number>,
  samples: readonly MetricOverlaySample[],
  timeOffsetMs: number,
  start: number,
  end: number,
  throughTimeMs = Infinity,
): MetricOverlayProjection {
  const line: MetricOverlayGeometry = { points: [], segments: [] }
  const pointsByQuality = new Map<number, number[]>()
  let previous: [number, number] | null = null
  let continuingSegment = false
  let minimum = Number.POSITIVE_INFINITY
  let maximum = Number.NEGATIVE_INFINITY
  const ordered = samples
    .map((sample, index) => ({ sample, index }))
    .sort((left, right) => left.sample.timeMs - right.sample.timeMs || left.index - right.index)

  for (const { sample } of ordered) {
    if (sample.timeMs > throughTimeMs) break
    const x = fractionalEpochIndex(primaryTimes, sample.timeMs + timeOffsetMs)
    if (
      x === null ||
      sample.value === null ||
      !Number.isFinite(sample.value) ||
      !Number.isFinite(x)
    ) {
      previous = null
      continuingSegment = false
      continue
    }

    const current: [number, number] = [x, sample.value]
    if (x >= start - 0.5 && x <= end - 0.5) {
      minimum = Math.min(minimum, sample.value)
      maximum = Math.max(maximum, sample.value)
    }

    // Keep one off-screen neighbour so an edge can cross the viewport boundary.
    if (x < start - 1 || x > end + 1) {
      previous = current
      continuingSegment = false
      continue
    }

    if (!continuingSegment) {
      line.segments.push(line.points.length / 2, previous ? 1 : 0)
      if (previous) line.points.push(...previous)
    }
    line.points.push(...current)
    line.segments[line.segments.length - 1] += 1
    continuingSegment = true

    const quality = Number.isFinite(sample.quality) ? sample.quality : 0
    const markers = pointsByQuality.get(quality)
    if (markers) markers.push(...current)
    else pointsByQuality.set(quality, [x, sample.value])
    previous = current
  }

  return {
    line,
    pointsByQuality,
    range:
      Number.isFinite(minimum) && Number.isFinite(maximum) ? { min: minimum, max: maximum } : null,
  }
}
