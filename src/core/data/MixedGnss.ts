import { crc24q } from './Crc24q'
import { validateNmeaChecksum } from './NmeaStreamParser'
import { MS_PER_DAY, nmeaClockMs, nmeaDateMs, zdaDateMs } from '../gnss/NmeaFix'
import { ReceiverFixQuality, emptyReceiverQuality } from '../gnss/ReceiverFixQuality'
import { binaryBlocks, type BinarySource } from '../file/BinaryBlocks'

export type MixedProtocol = 'nmea' | 'rtcm3'
export type FrameKind = MixedProtocol | 'unknown' | 'bad-nmea' | 'bad-rtcm3'
export interface MixedFrame {
  kind: FrameKind
  offset: number
  bytes: Uint8Array
  type?: string
  elapsedMs: number
}
type Receiver = (frame: MixedFrame) => void
const MAX_NMEA = 4096
const decoder = new TextDecoder('ascii')
const CR = 13,
  LF = 10,
  DOLLAR = 36,
  PREAMBLE = 0xd3
const MAX_RANGES = 128
const MAX_TYPES = 256

export function emptySummary() {
  return {
    receiver: emptyReceiverQuality(),
    nmea: 0,
    rtcm3: 0,
    nmeaBytes: 0,
    rtcmBytes: 0,
    unknownBytes: 0,
    checksumErrors: 0,
    crcErrors: 0,
    invalidBytes: 0,
    totalBytes: 0,
    durationMs: 0,
    hasClock: false,
    captureTimeMs: undefined as number | undefined,
    dateConflict: false,
    unresolvedWeek: false,
    types: {} as Record<string, number>,
    unknownRanges: [] as Array<{ offset: number; length: number }>,
    rangesTruncated: false,
  }
}
export type MixedSummary = ReturnType<typeof emptySummary>

/** A valid binary frame owns its whole payload, including any '$', CR, LF or D3.
 * Only an incomplete candidate is buffered between reads. All offsets refer to original bytes. */
export class MixedGnssParser {
  readonly summary = emptySummary()
  private readonly receiver = new ReceiverFixQuality(this.summary.receiver)
  private tail: Uint8Array = new Uint8Array()
  private lastTime: number | null = null
  private lastFixClock: number | null = null
  private typeCount = 0

  push(chunk: Uint8Array, receive: Receiver) {
    if (!chunk.length) return
    let bytes = chunk
    if (this.tail.length) {
      bytes = new Uint8Array(this.tail.length + chunk.length)
      bytes.set(this.tail)
      bytes.set(chunk, this.tail.length)
    }
    this.scan(bytes, false, receive)
  }

  finish(receive: Receiver) {
    this.scan(this.tail, true, receive)
  }

  private record(kind: FrameKind, bytes: Uint8Array, receive: Receiver, type?: string) {
    const s = this.summary
    const offset = s.totalBytes
    s.totalBytes += bytes.length
    if (kind === 'nmea' || kind === 'rtcm3') {
      s[kind]++
      if (kind === 'nmea') {
        s.nmeaBytes += bytes.length
        if (type && /(?:GGA|RMC|GST|ZDA)$/.test(type)) {
          const clock = nmeaClockMs(decoder.decode(bytes.subarray(0, 30)).split(',')[1])
          if (type.endsWith('GGA')) {
            const fields = decoder.decode(bytes).split('*')[0].split(',')
            this.lastFixClock = this.receiver.record(fields, clock) ? clock : null
          }
          if (clock !== null) {
            s.hasClock = true
            if (this.lastTime !== null) {
              let step = clock - this.lastTime
              if (step < -MS_PER_DAY / 2) step += MS_PER_DAY
              if (step >= 0) s.durationMs += step
              if (step >= 0) this.lastTime = clock
            } else this.lastTime = clock
            if (type.endsWith('RMC') || type.endsWith('ZDA')) {
              const f = decoder.decode(bytes).split('*')[0].split(',')
              // Some receivers report D here. Only use that date with an independent valid GGA at this epoch.
              const trusted = f[2] === 'A' || (f[2] === 'D' && this.lastFixClock === clock)
              const date = type.endsWith('RMC') ? (trusted ? nmeaDateMs(f[9]) : null) : zdaDateMs(f)
              if (date !== null) {
                const start = date + clock - s.durationMs
                if (s.captureTimeMs === undefined) s.captureTimeMs = start
                else if (Math.abs(s.captureTimeMs - start) > 1000) s.dateConflict = true
              }
            }
          }
        }
      } else s.rtcmBytes += bytes.length
      if (type) {
        if (!Object.hasOwn(s.types, type)) {
          if (this.typeCount >= MAX_TYPES) type = 'other'
          else this.typeCount++
        }
        s.types[type] = (s.types[type] ?? 0) + 1
      }
    } else if (kind === 'unknown') {
      s.unknownBytes += bytes.length
      const previous = s.unknownRanges.at(-1)
      if (previous && previous.offset + previous.length === offset) previous.length += bytes.length
      else if (s.unknownRanges.length < MAX_RANGES)
        s.unknownRanges.push({ offset, length: bytes.length })
      else s.rangesTruncated = true
    } else {
      s.invalidBytes += bytes.length
      if (kind === 'bad-nmea') s.checksumErrors++
      else s.crcErrors++
    }
    receive({ kind, bytes, offset, type, elapsedMs: s.durationMs })
  }

  private scan(input: Uint8Array, eof: boolean, receive: Receiver) {
    let i = 0
    const n = input.length
    while (i < n) {
      if (input[i] === PREAMBLE) {
        if (i + 3 > n && !eof) break
        if (i + 3 <= n && (input[i + 1] & 0xfc) === 0) {
          const size = (input[i + 1] << 8) | input[i + 2]
          const end = i + size + 6
          if (end > n && !eof) break
          if (end <= n && size >= 2) {
            if (crc24q(input, i, size + 6) === 0) {
              const type = String((input[i + 3] << 4) | (input[i + 4] >> 4))
              this.record('rtcm3', input.subarray(i, end), receive, type)
              i = end
              continue
            }
            // A corrupt length must not consume a good following frame.
            let next = i + 1
            while (next < end && input[next] !== PREAMBLE && input[next] !== DOLLAR) next++
            this.record('bad-rtcm3', input.subarray(i, next), receive)
            i = next
            continue
          }
        }
      } else if (input[i] === DOLLAR) {
        let end = i + 1
        while (
          end < n &&
          end - i <= MAX_NMEA &&
          input[end] >= 32 &&
          input[end] <= 126 &&
          input[end] !== DOLLAR
        )
          end++
        if (end === n && !eof && end - i <= MAX_NMEA) break
        const line = decoder.decode(input.subarray(i, end))
        const header = /^\$([A-Z0-9]{4,16}),/i.exec(line)
        if (header && end - i <= MAX_NMEA && /\*[0-9a-f]{2}$/i.test(line)) {
          if (input[end] === CR) {
            if (end + 1 === n && !eof) break
            end++
          }
          if (input[end] === LF) end++
          this.record(
            validateNmeaChecksum(line) ? 'nmea' : 'bad-nmea',
            input.subarray(i, end),
            receive,
            header[1],
          )
          i = end
          continue
        }
      }
      const start = i++
      while (i < n && input[i] !== DOLLAR && input[i] !== PREAMBLE) i++
      this.record('unknown', input.subarray(start, i), receive)
    }
    this.tail = new Uint8Array(input.subarray(i))
  }
}

export function sniffMixedGnss(input: Uint8Array) {
  if (!input.includes(PREAMBLE) || !input.includes(DOLLAR)) return false
  const parser = new MixedGnssParser()
  parser.push(input, () => {})
  parser.finish(() => {})
  return parser.summary.nmea > 0 && parser.summary.rtcm3 > 0
}

export function concatenateBytes(parts: readonly Uint8Array[]) {
  const bytes = new Uint8Array(parts.reduce((n, part) => n + part.length, 0))
  let offset = 0
  for (const part of parts) {
    bytes.set(part, offset)
    offset += part.length
  }
  return bytes
}

/** The consumer may await processing before reading the next block. Keep subarrays only for the current block. */
export async function scanMixedFile(
  source: BinarySource,
  onBlock: (frames: MixedFrame[], summary: MixedSummary) => void | Promise<void>,
  valid = () => true,
) {
  const parser = new MixedGnssParser()
  for await (const bytes of binaryBlocks(source, 0, source.size, valid)) {
    const frames: MixedFrame[] = []
    parser.push(bytes, (frame) => frames.push(frame))
    if (frames.length) await onBlock(frames, parser.summary)
  }
  const remaining: MixedFrame[] = []
  parser.finish((frame) => remaining.push(frame))
  if (remaining.length) await onBlock(remaining, parser.summary)
  return parser.summary
}

export type MixedObserver = (frames: MixedFrame[], summary: MixedSummary) => void
export interface MixedInput {
  name: string
  path?: string
  source: BinarySource
  summary?: MixedSummary
}

export function protocolBlock(frames: readonly MixedFrame[], kind: MixedProtocol) {
  return concatenateBytes(frames.filter((f) => f.kind === kind).map((f) => f.bytes))
}

export async function readProtocol(input: MixedInput, kind: MixedProtocol, valid = () => true) {
  const summary = input.summary ?? (await scanMixedFile(input.source, () => {}, valid))
  const size = kind === 'nmea' ? summary.nmeaBytes : summary.rtcmBytes
  if (!size || size > 2 * 1024 ** 3) throw new Error('没有可导出的有效帧，或输出超过 2 GiB')
  const bytes = new Uint8Array(size)
  let cursor = 0
  await scanMixedFile(
    input.source,
    (frames) => {
      for (const frame of frames) {
        if (frame.kind !== kind) continue
        bytes.set(frame.bytes, cursor)
        cursor += frame.bytes.length
      }
    },
    valid,
  )
  if (cursor !== size) throw new Error('源文件已变化，请重新导入')
  return bytes.buffer
}

/** Only normalized, verified sentences enter the text parser. Split export retains original line endings. */
export function solutionText(frames: readonly MixedFrame[]) {
  return frames
    .filter((f) => f.kind === 'nmea')
    .map((f) => decoder.decode(f.bytes).trimEnd() + '\r\n')
    .join('')
}

export function hasObservations(summary: MixedSummary) {
  return Object.keys(summary.types).some(
    (key) => /^(?:10(?:0[1-4]|1[0-2])|10[789][1-7]|11[0123][1-7])$/.test(key) || key === '1009',
  )
}
export function hasEphemeris(summary: MixedSummary) {
  return ['1019', '1020', '1041', '1042', '1044', '1045', '1046'].some((key) =>
    Boolean(summary.types[key]),
  )
}
