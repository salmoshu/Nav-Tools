/** StarRTK Moving Base v1.0. The original CSV contract ends after pitch_std_deg. */
export const movingBaseColumns = (
  'gps_week sow_s solved fixed hold_active heading_valid pitch_valid ' +
  'rover_x_m rover_y_m rover_z_m base_x_m base_y_m base_z_m dx_m dy_m dz_m ' +
  'east_m north_m up_m length_m length_error_m time_difference_s peak_phase_residual_m ' +
  'heading_deg pitch_deg heading_std_deg pitch_std_deg Q ns ratio ' +
  'sde_m sdn_m sdu_m sden_m sdnu_m sdue_m'
).split(' ')

export type Vector3 = [number, number, number]

export interface MovingBaseEpoch {
  week: number
  tow: number
  legacy: boolean
  solved: boolean
  fixed: boolean
  hold: boolean
  rover: Vector3 | null
  base: Vector3 | null
  delta: Vector3 | null
  enu: Vector3 | null
  length: number | null
  lengthError: number | null
  timeDifference: number | null
  residual: number | null
  rawHeading: number | null
  rawPitch: number | null
  /** Null when the corresponding publication flag is false. Installation offsets are already applied. */
  heading: number | null
  pitch: number | null
  headingStd: number | null
  pitchStd: number | null
  quality: number | null
  satellites: number | null
  ratio: number | null
  // The final six terms are in E, N, U, EN, NU, UE order.
  uncertainty: (number | null)[]
}

function split(line: string): string[] {
  // Empty CSV cells are significant, especially on single-point fallback.
  const separator = line.match(/[,;|]/)?.[0]
  return separator ? line.split(separator).map((s) => s.trim()) : line.split(/\s+/)
}

export function isMovingBaseHeader(line: string): boolean {
  return /^(?:[%#+]\s*)?(?:format\s*:\s*moving-base(?:-csv)?\s*$|gps_week[\s,;|]+sow_s[\s,;|]+solved\b.*\bheading_valid\b)/i.test(
    line.trim(),
  )
}

function numberOrNull(s: string): number | null {
  return !s || /^nan$/i.test(s) ? null : Number(s)
}

function triple(values: (number | null)[], i: number): Vector3 | null {
  const x = values[i],
    y = values[i + 1],
    z = values[i + 2]
  return x == null || y == null || z == null ? null : [x, y, z]
}

function ecef(values: (number | null)[], i: number): Vector3 | null {
  const v = triple(values, i)
  return v && Math.hypot(...v) > 1e6 ? v : null
}

/** Stateful per source. undefined means this row may be tried as an ordinary POS. */
export class MovingBaseParser {
  private order?: number[]
  private declared = false
  private width = 0

  reset(): void {
    this.order = undefined
    this.width = 0
    this.declared = false
  }

  parse(line: string, explicit = false): MovingBaseEpoch | null | undefined {
    if (isMovingBaseHeader(line)) {
      this.reset()
      this.declared = true
      const names = split(line.replace(/^[%#+]\s*/, '')).map((s) => s.toLowerCase())
      if (names[0] === 'gps_week') {
        this.width = names.length
        this.order = movingBaseColumns
          .slice(0, this.width)
          .map((k) => names.indexOf(k.toLowerCase()))
      }
      return null
    }
    if (/^[%+]/.test(line)) {
      if (/^[%+]\s*(GPST|UTC|JST)\b.*(latitude|x-ecef|e-baseline)/i.test(line)) this.reset()
      return undefined
    }
    const required = explicit || this.declared
    if (!/^\d{1,5}[\s,;|]/.test(line)) return required ? null : undefined
    const fields = split(line)
    const size = fields.length
    if (!required) {
      const flags = fields.slice(2, 7).filter((t) => t === '0' || t === '1').length
      // Reserve suspicious or damaged records. Falling through to LLH would
      // turn the five flags into a plausible coordinate and quality pair.
      if (flags < 5 && !((size === 36 || size === 27) && flags >= 4)) return undefined
      if (size < 8) return undefined
    }
    if ((size !== 36 && size !== 27) || (this.width && this.width !== size)) return null
    if (this.order?.includes(-1)) return null
    const v = (this.order ? this.order.map((i) => fields[i]) : fields).map(numberOrNull)
    if (v.some((t) => t !== null && !Number.isFinite(t))) return null
    const [week, tow, solved, fixed, hold, hValid, pValid] = v
    if (
      week === null ||
      !Number.isInteger(week) ||
      week < 0 ||
      week > 10000 ||
      tow === null ||
      tow < 0 ||
      tow >= 604800 ||
      v.slice(2, 7).some((x) => x !== 0 && x !== 1)
    )
      return null
    const legacy = size === 27
    const quality = v[27] ?? null,
      satellites = v[28] ?? null
    if (!legacy && (quality === null || ![0, 1, 2, 5].includes(quality))) return null
    if (satellites !== null && (!Number.isInteger(satellites) || satellites < 0)) return null
    const rover = solved ? ecef(v, 7) : null
    if (!rover && (v.slice(7, 10).some((x) => x !== null) || (solved && !legacy))) return null
    const base = rover && quality !== 5 ? ecef(v, 10) : null
    if (!base && quality !== 5 && v.slice(10, 13).some((x) => x !== null)) return null
    const rawHeading = base && v[23] !== null && v[23] >= 0 && v[23] <= 360 ? v[23] % 360 : null
    const rawPitch = base ? v[24] : null
    // Once a headerless stream is identified, a truncated tail must not be
    // retried as a seven-field GPS week / LLH position.
    this.declared = true
    return {
      week,
      tow,
      legacy,
      solved: !!solved,
      fixed: !!fixed,
      hold: !!hold,
      rover,
      base,
      delta: base ? triple(v, 13) : null,
      enu: base ? triple(v, 16) : null,
      length: base ? v[19] : null,
      lengthError: base ? v[20] : null,
      timeDifference: base ? v[21] : null,
      residual: base ? v[22] : null,
      rawHeading,
      rawPitch,
      heading: hValid ? rawHeading : null,
      pitch: pValid ? rawPitch : null,
      headingStd: base ? v[25] : null,
      pitchStd: base ? v[26] : null,
      quality,
      satellites,
      ratio: base ? (v[29] ?? null) : null,
      uncertainty: base ? v.slice(30) : [],
    }
  }
}
