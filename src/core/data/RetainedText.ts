import { TextLines } from './TextLines'

interface Batch {
  text: string
  rows: number
  anchor: number
}

/** Bound both string storage and the number of replay message objects created on stop.
 * Keep whole lines so an evicted prefix cannot become a syntactically valid new record. */
export class RetainedText {
  private readonly records = new TextLines()
  private batches: Batch[] = []
  private rows = 0
  private size = 0
  private headers: string[] = []
  truncated = false

  constructor(
    private readonly limit = 8 * 1024 * 1024,
    private readonly maxRows = 100_000,
  ) {}

  clear() {
    this.batches = []
    this.rows = 0
    this.size = 0
    this.records.reset()
    this.headers = []
    this.truncated = false
  }

  append(text: string, anchor: number) {
    this.records.push(text, (line) => {
      if (
        line.startsWith('%') &&
        /(?:latitude\(|x-ecef\(|e-baseline\(|(?:ref|slave)\s+pos\s*:)/i.test(line)
      )
        this.headers = [...this.headers.slice(-7), line]
      if (line.length + 1 > this.limit) {
        this.truncated = true
        return
      }
      let batch = this.batches.at(-1)
      if (
        !batch ||
        batch.text.length + line.length + 1 > Math.min(this.limit, 64 * 1024) ||
        batch.rows >= Math.min(1024, this.maxRows)
      ) {
        batch = { text: '', rows: 0, anchor }
        this.batches.push(batch)
      }
      batch.text += line + '\n'
      batch.rows++
      this.rows++
      this.size += line.length + 1
      while (this.size > this.limit || this.rows > this.maxRows) {
        const oldest = this.batches.shift()!
        this.size -= oldest.text.length
        this.rows -= oldest.rows
        this.truncated = true
      }
    })
    if (this.records.dropped) this.truncated = true
  }

  snapshot() {
    return {
      chunks: this.batches.map((b) => b.text),
      length: this.size,
      headers: this.truncated ? this.headers : [],
      anchor: this.batches[0]?.anchor ?? 0,
      truncated: this.truncated,
    }
  }
}
