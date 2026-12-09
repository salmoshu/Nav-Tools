/** Group markers by the quality of their own epoch, independently of line segments. */
export function groupPointsByQuality(
  points: ArrayLike<number>,
  qualityAt: (epochIndex: number) => number,
): Map<number, number[]> {
  const buckets = new Map<number, number[]>()
  for (let offset = 0; offset + 1 < points.length; offset += 2) {
    const x = points[offset]
    const y = points[offset + 1]
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    const quality = qualityAt(x)
    const bucket = buckets.get(quality)
    if (bucket) bucket.push(x, y)
    else buckets.set(quality, [x, y])
  }
  return buckets
}
