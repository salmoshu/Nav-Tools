import { validateNmeaChecksum } from './NmeaStreamParser'

export interface NmeaTrueHeading {
  type: 'HDT' | 'THS'
  degrees: number | null
}

/** Neither sentence carries a timestamp. A valid THS status takes priority within its GGA epoch. */
export function parseNmeaHeading(line: string): NmeaTrueHeading | null {
  const match = /^\$[A-Z0-9]{2}(HDT|THS),([^,*]*),([A-Z])\*[\dA-Fa-f]{2}$/.exec(line.trim())
  if (!match || !validateNmeaChecksum(match[0])) return null
  const [, type, angle, status] = match
  if (type === 'THS' && status === 'V') return { type, degrees: null }
  if ((type === 'HDT' ? status !== 'T' : status !== 'A') || !/^\d+(?:\.\d+)?$/.test(angle))
    return null
  const value = Number(angle)
  if (!Number.isFinite(value) || value > 360) return null
  return { type: type as NmeaTrueHeading['type'], degrees: value % 360 }
}
