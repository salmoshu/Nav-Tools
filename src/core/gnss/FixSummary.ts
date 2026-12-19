/** Constant-space summary for the accepted GGA/POS stream, independent of viewport retention. */
export class FixSummary {
  private total = 0
  private valid = 0
  private satellites = 0
  private satelliteCount = 0
  private hdop = 0
  private hdopCount = 0

  add(position?: { satellites: number | null; hdop: number | null }) {
    this.total++
    if (!position) return
    this.valid++
    if (position.satellites !== null && Number.isFinite(position.satellites)) {
      this.satellites += position.satellites
      this.satelliteCount++
    }
    if (position.hdop !== null && Number.isFinite(position.hdop)) {
      this.hdop += position.hdop
      this.hdopCount++
    }
  }

  read() {
    return {
      totalRecords: this.total,
      validPositions: this.valid,
      avgSatellites: this.satelliteCount ? this.satellites / this.satelliteCount : 0,
      avgHdop: this.hdopCount ? this.hdop / this.hdopCount : 0,
    }
  }
}
