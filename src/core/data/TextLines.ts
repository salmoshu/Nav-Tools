/** CR, LF, and CRLF all terminate records. Never parse the suffix of an oversized record.
 * Call finish at a known EOF. Serial packet boundaries are not record boundaries. */
export class TextLines {
  private tail = ''
  private skipping = false
  dropped = 0

  constructor(private readonly limit = 64 * 1024) {}

  get pending() {
    return this.tail
  }
  reset() {
    this.tail = ''
    this.skipping = false
    this.dropped = 0
  }
  push(input: string, consume: (line: string) => void) {
    const newline = /[\r\n]/g
    let start = 0
    for (;;) {
      const next = newline.exec(input)
      const end = next?.index ?? input.length
      if (!this.skipping) {
        if (this.tail.length + end - start > this.limit) {
          this.tail = ''
          this.skipping = true
          this.dropped++
        } else {
          this.tail += input.slice(start, end)
        }
      }
      if (!next) return
      this.finish(consume)
      start = end + 1
    }
  }
  finish(consume: (line: string) => void) {
    const line = this.tail
    this.tail = ''
    this.skipping = false
    if (line.length) consume(line)
  }
}
