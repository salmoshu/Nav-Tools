import type { FormatDetection } from './DataFormat'

type Source = 'serial' | 'network'
type DisplayChunk = { display: string; decoded: string }
interface ProbeHooks {
  detect: (bytes: Uint8Array) => FormatDetection | undefined
  acceptsMixed: () => boolean
  detected: (source: Source, result: FormatDetection) => void
  resolved: (
    source: Source,
    result: FormatDetection | undefined,
    bytes: Uint8Array[],
    text: DisplayChunk[],
  ) => void
}

const sampleSize = 64 * 1024
const probeTimeout = 5000
const mixedGracePeriod = 1200

/** Keep a bounded prefix until the protocol is known. The tail of a large final
 * packet is forwarded intact and the decision is made exactly once. */
export class StreamFormatProbe {
  private readonly prefix = new Uint8Array(sampleSize)
  private pending: DisplayChunk[] = []
  private pendingLength = 0
  private length = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private waiting = false
  private result?: FormatDetection
  private source?: Source
  private scanned = 0
  private done = true
  constructor(private readonly hooks: ProbeHooks) {}

  get finished() {
    return this.done
  }

  begin(source: Source) {
    this.reset()
    this.source = source
    this.done = false
  }
  reset() {
    this.clearTimer()
    this.source = undefined
    this.waiting = false
    this.done = true
    this.pending = []
    this.pendingLength = 0
    this.scanned = this.length = 0
    this.result = undefined
  }

  queue(display: string, decoded: string) {
    if (this.done) return
    this.pending.push({ display, decoded })
    this.pendingLength += display.length + decoded.length
    if (this.pendingLength > 4 * sampleSize || this.pending.length > sampleSize) this.finish()
  }
  push(bytes: Uint8Array, native: boolean) {
    if (!bytes.length || this.done) return
    if (this.timer === undefined) this.arm(probeTimeout)
    const count = Math.min(bytes.length, sampleSize - this.length)
    this.prefix.set(bytes.subarray(0, count), this.length)
    this.length += count
    if (this.length >= sampleSize) {
      this.finish(bytes.subarray(count))
      return
    }
    // Limit rescanning of long, fragmented or newline-heavy input.
    const increment = this.length <= 1024 ? 1 : this.length <= 8192 ? 256 : 1024
    if (
      this.length - this.scanned < increment &&
      (!bytes.includes(10) || this.length - this.scanned < 64)
    )
      return
    const result = this.inspect()
    if (!result || result.disabled || result.candidate) return
    if (
      native &&
      (result.format === 'nmea' || result.format === 'rtcm3') &&
      this.hooks.acceptsMixed()
    ) {
      if (!this.waiting) {
        this.waiting = true
        this.arm(mixedGracePeriod)
      }
      return
    }
    this.finish()
  }
  finish(tail?: Uint8Array) {
    if (this.done || !this.source) return
    if (this.scanned !== this.length) this.inspect()
    const { source, result, pending } = this
    const bytes: Uint8Array[] = this.length ? [this.prefix.slice(0, this.length)] : []
    if (tail?.length) bytes.push(tail)
    this.reset()
    if (bytes.length || pending.length) this.hooks.resolved(source, result, bytes, pending)
  }
  private inspect() {
    const result = this.hooks.detect(this.prefix.subarray(0, this.length))
    this.scanned = this.length
    if (result && this.source) {
      this.result = result
      this.hooks.detected(this.source, result)
    }
    return result
  }
  private arm(delay: number) {
    this.clearTimer()
    this.timer = setTimeout(() => this.finish(), delay)
  }
  private clearTimer() {
    if (this.timer !== undefined) clearTimeout(this.timer)
    this.timer = undefined
  }
}
