/** Incremental image2pipe parser shared by the browser worker and its tests. */
export class JpegStreamParser {
  private buffer: Uint8Array<ArrayBuffer>
  private length = 0
  private previousFF = false

  public constructor(private readonly maxBufferedBytes = 12 * 1024 * 1024) {
    this.buffer = new Uint8Array(Math.min(64 * 1024, maxBufferedBytes))
  }

  public push(chunk: Uint8Array): Uint8Array<ArrayBuffer>[] {
    const frames: Uint8Array<ArrayBuffer>[] = []
    for (let i = 0; i < chunk.length; i++) {
      const byte = chunk[i]
      if (this.previousFF && byte === 0xd8) {
        this.buffer[0] = 0xff
        this.length = 1
      }
      if (this.length >= this.maxBufferedBytes) this.length = 0
      if (this.length) {
        if (this.length === this.buffer.length) {
          const larger = new Uint8Array(Math.min(this.length * 2, this.maxBufferedBytes))
          larger.set(this.buffer)
          this.buffer = larger
        }
        this.buffer[this.length++] = byte
        if (this.previousFF && byte === 0xd9) {
          frames.push(this.buffer.slice(0, this.length))
          this.length = 0
        }
      }
      this.previousFF = byte === 0xff
    }
    return frames
  }

  public reset(): void {
    this.length = 0
    this.previousFF = false
  }
}
