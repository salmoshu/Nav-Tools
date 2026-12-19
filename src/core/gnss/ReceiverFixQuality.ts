import { MS_PER_DAY, ggaFix } from './NmeaFix'

export function emptyReceiverQuality() {
  return {
    valid: 0,
    fixed: 0,
    noFix: 0,
    invalid: 0,
    interruptions: 0,
    recoveries: 0,
    longestRecoveryMs: null as number | null,
    minSatellites: null as number | null,
    maxSatellites: null as number | null,
    outOfOrder: 0,
  }
}

/** Summarise only receiver GGA, independently of any RTCM solution.
 * A transition is observable only after a fixed solution. Silence alone does
 * not establish a loss, and an open interval is never a completed recovery. */
export class ReceiverFixQuality {
  private previousClock: number | null = null
  private elapsed = 0
  private wasFixed = false
  private lostAt: number | null = null

  constructor(readonly summary = emptyReceiverQuality()) {}

  record(fields: readonly string[], clock: number | null) {
    const result = this.summary
    const fix = ggaFix(fields)
    if (clock === null || (!fix.quality && fields[6] !== '0')) {
      result.invalid++
      return false
    }
    if (fix.quality) {
      result.valid++
      if (fix.rawQuality === 4) result.fixed++
      if (/^\d{1,3}$/.test(fields[7])) {
        const count = Number(fields[7])
        result.minSatellites = Math.min(result.minSatellites ?? count, count)
        result.maxSatellites = Math.max(result.maxSatellites ?? count, count)
      }
    } else result.noFix++
    if (this.previousClock !== null) {
      let delta = clock - this.previousClock
      if (delta < -MS_PER_DAY / 2) delta += MS_PER_DAY
      if (delta < 0 || delta > MS_PER_DAY / 2) {
        result.outOfOrder++
        return Boolean(fix.quality)
      }
      this.elapsed += delta
    }
    this.previousClock = clock
    const fixed = fix.rawQuality === 4
    if (this.wasFixed && !fixed) {
      this.lostAt = this.elapsed
      result.interruptions++
    }
    if (fixed && this.lostAt !== null) {
      result.recoveries++
      result.longestRecoveryMs = Math.max(result.longestRecoveryMs ?? 0, this.elapsed - this.lostAt)
      this.lostAt = null
    }
    this.wasFixed = fixed
    return Boolean(fix.quality)
  }
}
