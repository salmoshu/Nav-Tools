import { TextEpochStore } from './TextEpochStore'
import type { FileReplayCheckpoint } from './FilePlaybackService'
import type { FrameKind, MixedFrame } from '../data/MixedGnss'
import { readBytes, type BinarySource } from './BinarySource'

const kinds: FrameKind[] = ['nmea', 'rtcm3', 'unknown', 'bad-nmea', 'bad-rtcm3']

/** Keep an offset index, not the binary data or its much larger HEX rendering.
 * Arrival time controls playback, GNSS time controls the linked plots. */
export class MixedTimeline extends TextEpochStore {
  private checkpoint = 0
  private readonly measurement = new TextEpochStore()
  private readonly offsets = [0]
  private readonly frameKinds: number[] = []

  constructor(private readonly checkpoints?: readonly FileReplayCheckpoint[]) {
    super()
  }

  add(frame: MixedFrame) {
    const end = frame.offset + frame.bytes.length
    const tags = this.checkpoints
    while (tags && this.checkpoint < tags.length - 1 && tags[this.checkpoint].position < end)
      this.checkpoint++
    this.measurement.append(frame.elapsedMs)
    this.offsets.push(end)
    this.frameKinds.push(kinds.indexOf(frame.kind))
    return this.append(tags?.[this.checkpoint]?.tick ?? frame.elapsedMs)
  }

  finalize(sampleInterval: number) {
    if (this.checkpoints?.length) return 'tag'
    if (this.duration > 0) return 'gnss'
    const step = Math.max(1, Number.isFinite(sampleInterval) ? sampleInterval : 1)
    for (let i = 0; i < this.length; i++) this.timesMs[i] = i * step
    return 'order'
  }

  measurementElapsed(index: number) {
    return this.measurement.getElapsedTime(index)
  }
  measurementIndex(ms: number) {
    return this.measurement.findNearestElapsedTime(ms)
  }

  /** Keep all small captures visible. For longer recordings, page around the cursor. */
  page(index: number) {
    const small = this.length <= 10000 && this.offsets[this.length] <= 8 * 1024 ** 2
    if (small) return { start: 0, end: this.length }
    let start = index,
      end = index + 1
    while (
      start > 0 &&
      index - start < 1024 &&
      this.offsets[index] - this.offsets[start - 1] <= 2 * 1024 ** 2
    )
      start--
    while (
      end < this.length &&
      end - index < 512 &&
      this.offsets[end + 1] - this.offsets[index + 1] <= 2 * 1024 ** 2
    )
      end++
    return { start, end }
  }

  async readPage(source: BinarySource, page: { start: number; end: number }, valid: () => boolean) {
    const { start, end } = page
    const from = this.offsets[start]
    const bytes = await readBytes(source, from, this.offsets[end] - from, valid)
    const frames: MixedFrame[] = []
    for (let i = start; i < end; i++) {
      const offset = this.offsets[i]
      frames.push({
        offset,
        kind: kinds[this.frameKinds[i]],
        bytes: bytes.subarray(offset - from, this.offsets[i + 1] - from),
        elapsedMs: this.getElapsedTime(i),
      })
    }
    return frames
  }
}
