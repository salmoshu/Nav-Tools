import { describeNmeaSignal } from 'open-gnss-wasm/signals.js'
import type { SatelliteSignalSample, SatelliteDetailSample } from './SatelliteDetailEpochStore'
export const satelliteSystems = [
  'OTHER',
  'GPS',
  'GLONASS',
  'GALILEO',
  'BEIDOU',
  'QZSS',
  'SBAS',
  'NAVIC',
]
// 根据Talker ID判断星座类型
function nmeaSatelliteIdentity(talker: string, rawPrn: number) {
  if (!Number.isInteger(rawPrn) || rawPrn < 1) return undefined
  if (['GQ', 'GP', 'GN'].includes(talker) && rawPrn >= 193 && rawPrn <= 202)
    return { constellation: 'QZSS', prn: rawPrn - 192 }
  if (talker === 'GP' && rawPrn >= 33 && rawPrn <= 64) return { constellation: 'SBAS', prn: rawPrn }
  if (talker === 'GN' && rawPrn >= 65 && rawPrn <= 96)
    return { constellation: 'GLONASS', prn: rawPrn - 64 }
  const constellation = getConstellationFromTalkerId(talker)
  const prn = constellation === 'GLONASS' && rawPrn > 64 ? rawPrn - 64 : rawPrn
  if (constellation === 'QZSS' && prn > 10) return undefined
  return { constellation, prn }
}

function getConstellationFromTalkerId(talkerId: string): string {
  switch (talkerId) {
    case 'GP':
      return 'GPS'
    case 'GL':
      return 'GLONASS'
    case 'GA':
      return 'GALILEO'
    case 'GB':
    case 'BD':
      return 'BEIDOU'
    case 'GQ':
      return 'QZSS'
    case 'GI':
      return 'NAVIC'
    case 'GS':
      return 'SBAS'
    default:
      return 'UNKNOWN'
  }
}

/** Pure satellite sentence parsers. The caller validates the NMEA checksum once. */
export function parseGsvFrame(sentence: string) {
  const parts = sentence.slice(0, sentence.indexOf('*')).split(',')
  if (parts.length < 8) return
  const [, totalMessages, messageNumber, satellitesInView] = parts
  const talker = sentence.substring(1, 3)
  const signal = (parts.length - 4) % 4 === 1 ? parts.at(-1)!.trim().toUpperCase() : ''
  const hasSignal = /^[1-9A-F]$/.test(signal)
  const timestamp = new Date().toISOString()
  const satellites: SatelliteDetailSample[] = []
  for (let i = 4; i + 3 < parts.length; i += 4) {
    const identity = nmeaSatelliteIdentity(talker, Number(parts[i]))
    if (!identity) continue
    const level = Number(parts[i + 3])
    const snr = Number.isFinite(level) ? Math.max(0, level) : 0
    const satellite: SatelliteDetailSample = {
      constellation: identity.constellation,
      prn: identity.prn,
      snr,
      elevation: Number(parts[i + 1]) || 0,
      azimuth: Number(parts[i + 2]) || 0,
      timestamp,
    }
    if (!parts[i + 1] || !parts[i + 2]) satellite.positionKnown = false
    if (hasSignal) {
      const description = describeNmeaSignal(
        satelliteSystems.indexOf(identity.constellation),
        signal,
      )
      const reading: SatelliteSignalSample = {
        id: 'nmea:' + signal,
        label: description?.label ?? 'Signal ' + signal,
        band: description?.band,
        snr,
      }
      satellite.signals = [reading]
    }
    satellites.push(satellite)
  }
  return {
    source: talker + ':' + signal,
    totalMessages: Number(totalMessages),
    messageNumber: Number(messageNumber),
    satellites,
    satellitesInView,
  }
}

const systemTalkers: Record<string, string> = {
  1: 'GP',
  2: 'GL',
  3: 'GA',
  4: 'GB',
  5: 'GQ',
  6: 'GI',
}
export function parseGsaFrame(sentence: string) {
  const parts = sentence.slice(0, sentence.indexOf('*')).split(',')
  if (parts.length < 18) return
  const talker = sentence.substring(1, 3)
  const system = talker === 'GN' ? (systemTalkers[parts[18]] ?? talker) : talker
  const used: Array<{ constellation: string; prn: number }> = []
  if (Number(parts[2]) >= 2) {
    for (let i = 3; i < 15; i++) {
      const id = nmeaSatelliteIdentity(system, Number(parts[i]))
      if (id) used.push(id)
    }
  }
  return { used, pdop: parts[15], hdop: parts[16] }
}
