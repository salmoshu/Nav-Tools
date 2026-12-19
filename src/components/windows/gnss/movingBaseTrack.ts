import { computed, type Ref } from 'vue'
import type { AntennaRole, GnssAttitude } from '@/composables/gnss/useGnssAttitude'
import type { NumericEpochStore } from '@/core/gnss/NumericEpochStore'

type Point = [number, number, number]

const coordinates = {
  rover: { grid: ['ROVER_E', 'ROVER_N'], map: ['ROVER_LON', 'ROVER_LAT'] },
  base: { grid: ['BASE_E', 'BASE_N'], map: ['BASE_LON', 'BASE_LAT'] },
} as const

export function gridAntennaPoint(
  history: NumericEpochStore,
  index: number,
  role: AntennaRole,
): Point | undefined {
  const [e, n] = coordinates[role].grid
  const east = history.getValue(e, index)
  const north = history.getValue(n, index)
  if (east === null || north === null) return undefined
  return [east, north, history.getValue('QUALITY', index) ?? 0]
}

/** Keep the receiver's Rover buffers intact, including during a reference-file comparison. */
export function useAntennaTrack(
  attitude: GnssAttitude,
  antenna: Ref<AntennaRole>,
  space: 'grid' | 'map',
) {
  let previous: NumericEpochStore | undefined
  let previousRole: AntennaRole | undefined
  let points: Point[] = []
  let breaks = new Set<number>()
  let processed = 0
  let firstEpoch = -1
  let lastEpoch = -1

  function reset() {
    processed = 0
    points = []
    breaks = new Set()
    firstEpoch = lastEpoch = -1
  }

  return computed(() => {
    const role = antenna.value
    const history = attitude.history.value
    if (history !== previous || role !== previousRole || history.length < processed) {
      previous = history
      previousRole = role
      reset()
    }
    if (role === 'rover' || attitude.source.value !== 'mb') return null
    const fields = coordinates[role][space]

    // Only the last published epoch can be corrected in place. Keep tuple identities
    // stable on ordinary appends so both renderers can reuse the existing track.
    const tail = points.at(-1)
    if (
      tail &&
      lastEpoch === processed - 1 &&
      (history.getValue(fields[0], lastEpoch) !== tail[0] ||
        history.getValue(fields[1], lastEpoch) !== tail[1] ||
        history.getValue('QUALITY', lastEpoch) !== tail[2])
    ) {
      reset()
    }
    // Revisit a missing tail in case the correction supplied its position.
    const start = lastEpoch < processed - 1 ? processed - 1 : processed
    for (let i = start; i < history.length; i++) {
      const x = history.getValue(fields[0], i)
      const y = history.getValue(fields[1], i)
      if (x === null || y === null) continue
      if (!points.length) firstEpoch = i
      else if (i !== lastEpoch + 1 || history.isGap(i)) breaks.add(points.length)
      points.push([x, y, history.getValue('QUALITY', i) ?? 0])
      lastEpoch = i
    }
    processed = history.length
    return { history, fields, points, breaks, firstEpoch, lastEpoch }
  })
}

export const ANTENNA_BLUE = '#1677ed'

export interface OverlayTrackChunk {
  role: AntennaRole
  path: Path2D
  lines: [number, number][][]
  bounds: [number, number, number][]
}

const CHUNK = 1024

function segment(
  store: NumericEpochStore,
  role: AntennaRole,
  start: number,
  end: number,
): OverlayTrackChunk {
  const path = new Path2D()
  const lines: OverlayTrackChunk['lines'] = []
  const {
    grid: [e, n],
    map: [lng, latitude],
  } = coordinates[role]
  let current: [number, number][] | null = null
  let xmin = Infinity,
    ymin = Infinity,
    xmax = -Infinity,
    ymax = -Infinity
  // Continue across chunk boundaries only if this antenna has consecutive positions.
  for (let i = Math.max(0, start - 1); i < end; i++) {
    const east = store.getValue(e, i),
      north = store.getValue(n, i)
    const lat = store.getValue(latitude, i),
      lon = store.getValue(lng, i)
    if (east === null || north === null || lat === null || lon === null) {
      current = null
      continue
    }
    if (!current || store.isGap(i)) {
      path.moveTo(east, north)
      current = []
      lines.push(current)
    } else path.lineTo(east, north)
    current.push([lat, lon])
    xmin = Math.min(xmin, east)
    xmax = Math.max(xmax, east)
    ymin = Math.min(ymin, north)
    ymax = Math.max(ymax, north)
  }
  return {
    role,
    path,
    lines,
    bounds:
      xmin === Infinity
        ? []
        : [
            [xmin, ymin, 0],
            [xmax, ymax, 0],
          ],
  }
}

/** During playback the cursor changes, while completed track chunks remain immutable. */
export function useOverlayTrack(attitude: GnssAttitude, overlay: Ref<AntennaRole | null>) {
  let chunks: OverlayTrackChunk[] = []
  let previous: NumericEpochStore | undefined
  return computed(() => {
    const store = attitude.history.value
    const role = overlay.value
    if (previous !== store || !store.length || chunks[0]?.role !== role) chunks = []
    previous = store
    if (!role || attitude.source.value !== 'mb' || !store.length) return []
    const count = Math.ceil(store.length / CHUNK)
    // Last row can be replaced by a correction with the same timestamp.
    const first = Math.max(0, chunks.length - 1)
    chunks = chunks.slice(0, first)
    for (let i = first; i < count; i++)
      chunks.push(segment(store, role, i * CHUNK, Math.min(store.length, (i + 1) * CHUNK)))
    return chunks
  })
}

interface Pixel {
  x: number
  y: number
}

/** Clockwise from north, with screen Y increasing downwards. */
export function screenBearing(dx: number, dy: number) {
  return ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360
}

/** Physical Base → Rover direction, independent of selected antenna and heading offset. */
export function baseToRoverArrow(base: Pixel, rover: Pixel, radius: number, size: Pixel) {
  const dx = rover.x - base.x
  const dy = rover.y - base.y
  const distance = Math.hypot(dx, dy)
  if (!Number.isFinite(distance) || distance === 0) return null
  const angle = screenBearing(dx, dy)
  // Keep a fixed-size arrowhead clear of the dots even when both antennas fit in one pixel.
  const margin = radius + 13
  const candidates =
    distance >= 2 * margin
      ? [distance / 2, margin, distance - margin]
      : [distance + margin, -margin]
  for (const offset of candidates) {
    const x = base.x + (dx * offset) / distance
    const y = base.y + (dy * offset) / distance
    if (x >= 8 && y >= 8 && x <= size.x - 8 && y <= size.y - 8) return { x, y, angle }
  }
  return null
}

export function drawDirection(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  heading: number,
  offset = 0,
) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate((heading * Math.PI) / 180)
  ctx.translate(0, 8 - offset)
  ctx.fillStyle = ANTENNA_BLUE
  ctx.strokeStyle = '#fff'
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(0, -15)
  ctx.lineTo(6, 0)
  ctx.lineTo(0, -3)
  ctx.lineTo(-6, 0)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()
  ctx.restore()
}
