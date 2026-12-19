const NMEA_SENTENCE = /\$[^*$\r\n]*\*[0-9A-F]{2}/gi

export function calculateNmeaChecksum(sentence: string): string {
  const end = sentence.indexOf('*') === -1 ? sentence.length : sentence.indexOf('*')
  let checksum = 0
  for (let index = 1; index < end; index += 1) checksum ^= sentence.charCodeAt(index)
  return checksum.toString(16).toUpperCase().padStart(2, '0')
}

export function validateNmeaChecksum(sentence: string): boolean {
  if (!sentence.startsWith('$')) return false
  const asterisk = sentence.indexOf('*')
  if (asterisk === -1) return false
  const expected = sentence.slice(asterisk + 1, asterisk + 3).toUpperCase()
  return /^[0-9A-F]{2}$/.test(expected) && calculateNmeaChecksum(sentence) === expected
}

export class NmeaStreamParser {
  private buffer = ''

  public constructor(
    private readonly maxBufferLength = 50_000,
  ) {}

  public dropped = 0

  public push(chunk: string): string[] {
    const text = this.buffer + chunk
    const sentences: string[] = []
    let end = 0
    for (const match of text.matchAll(NMEA_SENTENCE)) {
      const start = match.index!
      if (start > end && text.indexOf('$',end) < start) this.dropped++
      if (match[0].length <= this.maxBufferLength) sentences.push(match[0])
      else this.dropped++
      end = start + match[0].length
    }
    // Only a suffix starting at the most recent '$' can be a partial sentence.
    const tail = text.slice(end)
    const start = tail.lastIndexOf('$')
    if (start > 0 && tail.indexOf('$') < start) this.dropped++
    this.buffer = start < 0 ? '' : tail.slice(start)
    if (this.buffer.length > this.maxBufferLength || /[\r\n]/.test(this.buffer)) {
      this.buffer = ''
      this.dropped++
    }
    return sentences
  }

  public clear(): void {
    this.dropped = 0
    this.buffer = ''
  }
}
