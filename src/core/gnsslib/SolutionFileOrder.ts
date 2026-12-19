import { MovingBaseParser } from './MovingBase'
import { validateNmeaChecksum } from '../data/NmeaStreamParser'

function rmcTimestamp(line: string): number | undefined {
  if (!/^\$..RMC,/.test(line) || !validateNmeaChecksum(line)) return
  const [, clock, , , , , , , , date] = line.split(',')
  if (!/^\d{6}(?:\.\d+)?$/.test(clock) || !/^\d{6}$/.test(date)) return
  const year = Number(date.slice(4))
  return Date.UTC(
    year + (year >= 80 ? 1900 : 2000),
    Number(date.slice(2, 4)) - 1,
    Number(date.slice(0, 2)),
    Number(clock.slice(0, 2)),
    Number(clock.slice(2, 4)),
    0,
    Math.round(Number(clock.slice(4)) * 1000),
  )
}

/**
 * A backward StarRTK pass emits complete epochs newest first. Probe only the
 * first two epochs, so forward logs and ordinary files can still stream.
 * For StarRTK NMEA, preserve every RMC/GSV/GGA/HDT/THS group in wire order.
 * Reorder the original rows before both the message and position indexes.
 */
export class SolutionFileOrder {
  private readonly parser = new MovingBaseParser()
  private readonly pending: { time: number; line: string }[] = []
  private tail = ''
  private forward = false
  private nmeaTime?: number
  private checkedOrder = false

  private queue(time: number, line: string, ready: string[]): void {
    const previous = this.pending[0]
    this.pending.push({ time, line })
    if (!previous || this.checkedOrder) return
    this.checkedOrder = true
    if (time >= previous.time) this.flushForward(ready)
  }

  private flushForward(ready: string[]): void {
    this.forward = true
    for (const entry of this.pending) ready.push(entry.line)
    this.pending.length = 0
  }

  constructor(private emit: (text: string) => void) {}

  push(text: string): void {
    if (this.forward) return this.emit(text)
    const lines = (this.tail + text).split(/\r?\n/)
    this.tail = lines.pop() ?? ''
    const ready: string[] = []
    for (const line of lines) {
      if (this.forward) {
        ready.push(line)
        continue
      }
      const trimmed = line.trim()
      const rmc = rmcTimestamp(trimmed)
      if (rmc !== undefined && (!this.pending.length || this.nmeaTime !== undefined)) {
        this.nmeaTime = rmc
        this.queue(rmc, line, ready)
        continue
      }
      if (this.nmeaTime !== undefined) {
        this.pending.push({ time: this.nmeaTime, line })
        // A lone RMC followed by a long arbitrary stream isn't a reverse pass.
        if (!this.checkedOrder && this.pending.length >= 256) this.flushForward(ready)
        continue
      }
      const mb = this.parser.parse(trimmed)
      if (mb) {
        const time = mb.week * 604800 + mb.tow
        this.queue(time, line, ready)
      } else if (this.pending.length) {
        this.pending.push({ time: this.pending[this.pending.length - 1].time, line })
      } else {
        ready.push(line)
        if (mb === undefined && trimmed && !/^[%+#]/.test(trimmed)) this.forward = true
      }
    }
    if (ready.length) this.emit(ready.join('\n') + '\n')
    if (this.forward && this.tail) {
      this.emit(this.tail)
      this.tail = ''
    }
  }

  finish(): void {
    if (this.tail) this.push('\n')
    this.pending.sort((a, b) => a.time - b.time)
    for (let i = 0; i < this.pending.length; i += 512) {
      this.emit(
        this.pending
          .slice(i, i + 512)
          .map((row) => row.line)
          .join('\n') + '\n',
      )
    }
    this.pending.length = 0
  }
}
