/**
 * Shared index for append-only GNSS numeric and satellite series. One 32-bit
 * word records the valid samples in a block and another records line breaks.
 * Extrema retain their original offsets, so no value precision is lost.
 * Only pages intersecting requested viewports are allocated.
 */
const BLOCK = 32
const PAGE = 256

export interface NumericSeriesExtraction {
  /** Flat [epochIndex, value, ...] pairs. */
  points: number[]
  /** Flat [pointOffset, pointCount, ...] WebGL line-strip ranges. */
  segments: number[]
  lod: boolean
}

export interface NumericRange {
  min: number
  max: number
}

class Page {
  readonly valid = new Uint32Array(PAGE)
  readonly breaks = new Uint32Array(PAGE)
  readonly lows = new Uint8Array(PAGE)
  readonly highs = new Uint8Array(PAGE)
  readonly filled = new Uint8Array(PAGE)
  get byteLength(): number {
    return (
      this.valid.byteLength +
      this.breaks.byteLength +
      this.lows.byteLength +
      this.highs.byteLength +
      this.filled.byteLength
    )
  }
}

// Half-open range intersecting the block that starts at base.
function mask(base: number, from: number, until: number): number {
  return (-1 << Math.max(0, from - base)) & (0xffffffff >>> Math.max(0, base + BLOCK - until))
}

function firstBit(bits: number): number {
  return 31 - Math.clz32(bits & -bits)
}

export class EpochSeriesIndex {
  private readonly pages: Page[] = []

  constructor(
    private readonly read: (index: number) => number,
    private readonly gap: (index: number) => boolean = () => false,
  ) {}

  get byteLength(): number {
    return this.pages.reduce((bytes, page) => bytes + page.byteLength, 0)
  }

  /** After an in-place RMC/VTG correction even a full block can be stale. */
  invalidate(index: number): void {
    const block = Math.floor(index / BLOCK)
    const page = this.pages[Math.floor(block / PAGE)]
    if (page) page.filled[block % PAGE] = 0
  }

  private pageFor(block: number, length: number): Page {
    const page = (this.pages[Math.floor(block / PAGE)] ??= new Page())
    const pos = block % PAGE
    const base = block * BLOCK
    const count = Math.min(BLOCK, length - base)
    if (page.filled[pos] === count) return page

    let valid = 0
    let breaks = 0
    let min = Infinity
    let max = -Infinity
    for (let i = 0; i < count; i++) {
      const value = this.read(base + i)
      if (!Number.isFinite(value)) {
        breaks |= 1 << i
        continue
      }
      valid |= 1 << i
      if (this.gap(base + i)) breaks |= 1 << i
      if (value < min) {
        min = value
        page.lows[pos] = i
      }
      if (value > max) {
        max = value
        page.highs[pos] = i
      }
    }
    page.valid[pos] = valid
    page.breaks[pos] = breaks
    page.filled[pos] = count
    return page
  }

  private hasBreak(length: number, from: number, until: number): boolean {
    for (let b = Math.floor(from / BLOCK); b * BLOCK < until; b++) {
      if (this.pageFor(b, length).breaks[b % PAGE] & mask(b * BLOCK, from, until)) return true
    }
    return false
  }

  /** Interior blocks use their cached extrema. Only the two edges need a scan. */
  private extrema(length: number, from: number, until: number): [number, number] {
    let low = -1
    let high = -1
    let min = Infinity
    let max = -Infinity
    for (let b = Math.floor(from / BLOCK); b * BLOCK < until; b++) {
      const base = b * BLOCK
      const page = this.pageFor(b, length)
      const pos = b % PAGE
      let bits = page.valid[pos] & mask(base, from, until)
      if (!bits) continue
      if (bits >>> 0 === page.valid[pos]) {
        const lo = base + page.lows[pos]
        const hi = base + page.highs[pos]
        const loValue = this.read(lo)
        const hiValue = this.read(hi)
        if (loValue < min) {
          min = loValue
          low = lo
        }
        if (hiValue > max) {
          max = hiValue
          high = hi
        }
      } else {
        while (bits) {
          const index = base + firstBit(bits)
          const value = this.read(index)
          if (value < min) {
            min = value
            low = index
          }
          if (value > max) {
            max = value
            high = index
          }
          bits &= bits - 1
        }
      }
    }
    return [low, high]
  }

  range(length: number, start: number, end: number): NumericRange | null {
    if (!length) return null
    const from = Math.max(0, Math.min(Math.floor(start), length - 1))
    const until = Math.max(from, Math.min(Math.floor(end), length - 1)) + 1
    const [low, high] = this.extrema(length, from, until)
    return low < 0 ? null : { min: this.read(low), max: this.read(high) }
  }

  extract(length: number, start: number, end: number, maxPoints: number): NumericSeriesExtraction {
    const budget = Math.floor(maxPoints)
    if (!length || !(budget > 0)) return { points: [], segments: [], lod: false }
    const from = Math.max(0, Math.min(Math.floor(start), length - 1))
    const until = Math.max(from, Math.min(Math.floor(end), length - 1)) + 1
    const indices: number[] = []
    let last = -1
    for (let b = Math.floor(from / BLOCK); b * BLOCK < until; b++) {
      const base = b * BLOCK
      let bits = this.pageFor(b, length).valid[b % PAGE] & mask(base, from, until)
      if (!bits) continue
      last = base + 31 - Math.clz32(bits)
      while (bits && indices.length <= budget) {
        indices.push(base + firstBit(bits))
        bits &= bits - 1
      }
    }
    const lod = indices.length > budget
    const selected = lod ? this.decimate(length, indices[0], last, budget) : indices
    const points: number[] = []
    const segments: number[] = []
    let strip = 0
    for (let i = 0; i < selected.length; i++) {
      const index = selected[i]
      if (i && this.hasBreak(length, selected[i - 1] + 1, index + 1)) {
        segments.push(strip, i - strip)
        strip = i
      }
      points.push(index, this.read(index))
    }
    if (selected.length) segments.push(strip, selected.length - strip)
    return { points, segments, lod }
  }

  private decimate(length: number, first: number, last: number, budget: number): number[] {
    if (budget === 1) return [first]
    if (budget === 2) return [first, last]
    const count = Math.max(1, Math.floor((budget - 2) / 2))
    const interior = last - first - 1
    const selected = [first]
    let from = first + 1
    for (let bucket = 1; bucket <= count; bucket++) {
      const until = first + 1 + Math.floor((interior * bucket) / count)
      const [low, high] = this.extrema(length, from, until)
      from = until
      if (low < 0) continue
      const a = Math.min(low, high)
      const b = Math.max(low, high)
      if (budget === 3) {
        const baseline = (this.read(first) + this.read(last)) / 2
        selected.push(
          Math.abs(this.read(a) - baseline) >= Math.abs(this.read(b) - baseline) ? a : b,
        )
      } else {
        selected.push(a)
        if (a !== b) selected.push(b)
      }
    }
    selected.push(last)
    return selected
  }
}
