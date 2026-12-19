export const MS_PER_DAY = 86_400_000

export function nmeaNumber(text?: string): number | null {
  if (!text || !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(text)) return null
  const value = Number(text)
  return Number.isFinite(value) ? value : null
}

export function nmeaClockMs(value?: string): number | null {
  const parts = value?.match(/^(\d{2})(\d{2})(\d{2}(?:\.\d+)?)$/)
  if (!parts) return null
  const [hour, minute, second] = parts.slice(1).map(Number)
  if (hour > 23 || minute > 59 || second >= 60) return null
  // Reserve midnight for a real rollover, including when the receiver prints sub-ms digits.
  return Math.min(MS_PER_DAY - 1, Math.round((hour * 3600 + minute * 60 + second) * 1000))
}

export function nmeaDateMs(value?: string): number | null {
  if (!value || !/^\d{6}$/.test(value)) return null
  const day = Number(value.slice(0, 2))
  const month = Number(value.slice(2, 4))
  const yy = Number(value.slice(4))
  const year = yy >= 80 ? 1900 + yy : 2000 + yy
  const stamp = Date.UTC(year, month - 1, day)
  const date = new Date(stamp)
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? stamp
    : null
}

/** Validate the four-digit UTC date in ZDA without applying the RMC century pivot. */
export function zdaDateMs(fields: readonly string[]): number | null {
  const [, , day, month, year] = fields
  if (
    !/^\d{2}$/.test(day) ||
    !/^\d{2}$/.test(month) ||
    !/^\d{4}$/.test(year) ||
    Number(year) < 1970
  )
    return null
  const value = Date.UTC(Number(year), Number(month) - 1, Number(day))
  const d = new Date(value)
  if (
    d.getUTCFullYear() !== Number(year) ||
    d.getUTCMonth() + 1 !== Number(month) ||
    d.getUTCDate() !== Number(day)
  )
    return null
  return value
}

/** An RMC or ZDA date anchors the stream. GGA clocks can subsequently cross midnight on their own. */
export class NmeaCalendar {
  private previous: number | null = null
  private dated = false

  reset() {
    this.previous = null
    this.dated = false
  }

  advance(timeOfDayMs: number, dateMs: number | null = null) {
    let day =
      dateMs ?? (this.previous === null ? 0 : Math.floor(this.previous / MS_PER_DAY) * MS_PER_DAY)
    if (
      dateMs === null &&
      this.previous !== null &&
      day + timeOfDayMs < this.previous - MS_PER_DAY / 2
    )
      day += MS_PER_DAY
    if (dateMs !== null) this.dated = true
    this.previous = day + timeOfDayMs
    return { timeMs: this.previous, utcTimeMs: this.dated ? this.previous : null }
  }
}

export function calendarLabel(timeMs: number, dated: boolean): string {
  const iso = new Date(timeMs).toISOString()
  return dated ? iso.slice(0, 10).replaceAll('-', '/') + ' ' + iso.slice(11, 23) : iso.slice(11, 23)
}

function coordinate(text: string, direction: string, latitude: boolean): number | null {
  if (!(latitude ? /^[NS]$/ : /^[EW]$/).test(direction)) return null
  if (!/^\d{3,5}(?:\.\d+)?$/.test(text)) return null
  const raw = Number(text)
  const degrees = Math.floor(raw / 100)
  const minutes = raw - degrees * 100
  const value = degrees + minutes / 60
  if (!Number.isFinite(value) || minutes >= 60 || value > (latitude ? 90 : 180)) return null
  return direction === 'S' || direction === 'W' ? -value : value
}

export function nmeaCoordinates(fields: readonly string[], start: number) {
  const latitude = coordinate(fields[start], fields[start + 1], true)
  const longitude = coordinate(fields[start + 2], fields[start + 3], false)
  if (latitude === null || longitude === null || (latitude === 0 && longitude === 0)) return null
  return { latitude, longitude }
}

export function ggaFix(fields: readonly string[]) {
  const rawQuality = /^[1-8]$/.test(fields[6]) ? Number(fields[6]) : 0
  const coords = rawQuality ? nmeaCoordinates(fields, 2) : null
  const altitudeMsl = nmeaNumber(fields[9])
  const separation = fields[11] ? nmeaNumber(fields[11]) : 0
  // Some receivers omit geoid separation. In that case use the reported height consistently.
  const height = altitudeMsl === null || separation === null ? null : altitudeMsl + separation
  return {
    coords,
    rawQuality,
    quality: coords ? ggaDisplayQuality(rawQuality) : 0,
    height,
    altitudeMsl,
  }
}

export function rmcModeToQuality(status: string, mode: string): number {
  if (status !== 'A' || mode === 'N') return 0
  return mode === 'R' ? 4 : mode === 'F' ? 5 : mode === 'D' ? 2 : mode === 'E' ? 9 : 1
}

// The shared plot palette reserves 6 for PPP, 7/8 for manual/simulation and 9 for DR.
// The receiver's original quality field remains available for inspection.
export function rtkQualityToGnssQuality(quality: number): number {
  return [0, 4, 5, 2, 2, 1, 6, 9][quality] ?? 0
}

export function nmeaQualityToRtkQuality(quality: number): number {
  return [0, 5, 4, 6, 1, 2, 7, 0, 0][quality] ?? 0
}

export function ggaDisplayQuality(quality: number): number {
  if (quality === 7 || quality === 8) return quality
  return rtkQualityToGnssQuality(nmeaQualityToRtkQuality(quality))
}
