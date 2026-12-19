import { scanMixedFile, protocolBlock, type MixedObserver } from '../data/MixedGnss'
import { binaryBlocks, MAX_MATERIALIZED_BYTES, readBytes } from '../file/BinarySource'
import type { LoadedRtcmBytes } from './RtcmFileAccess'
import type { GnssRawDataset, GnssRawKind, GnssStreamStats } from './types'
import type { RtcmWorkerRequest } from './rtcm.worker'

export class GnssFileDecode {
  private cancelled = false
  private reject?: (reason: Error) => void
  constructor(
    private readonly worker: Worker,
    private readonly progress: (done: number, total: number, stats?: GnssStreamStats) => void,
  ) {}

  cancel() {
    this.cancelled = true
    this.reject?.(new Error('文件解码已取消'))
  }

  private async request(message: RtcmWorkerRequest) {
    if (this.cancelled) throw new Error('文件解码已取消')
    const w = this.worker
    try {
      return await new Promise<{ stats?: GnssStreamStats; dataset?: GnssRawDataset }>(
        (resolve, reject) => {
          this.reject = reject
          w.onerror = (event) => reject(new Error(event.message || 'GNSS-Raw 解码 Worker 启动失败'))
          w.onmessage = ({ data }) => {
            if (data?.type === 'error') reject(new Error(String(data.message ?? '解码失败')))
            else if (data?.type === 'progress') this.progress(data.done, data.total, data.stats)
            else if (['done', 'stream-started', 'block-done'].includes(data?.type)) resolve(data)
          }
          w.postMessage(message, message.buffers)
        },
      )
    } finally {
      this.reject = undefined
      w.onmessage = null
      w.onerror = null
    }
  }

  async decode(
    kind: GnssRawKind,
    items: LoadedRtcmBytes[],
    mixed?: MixedObserver,
  ): Promise<GnssRawDataset> {
    const valid = () => !this.cancelled
    if (kind === 'rtcm') {
      const source = items[0].source
      await this.request({ type: 'stream-start', file: true, buffers: [] })
      let done = 0
      if (mixed) {
        await scanMixedFile(
          source,
          async (frames, summary) => {
            mixed(frames, summary)
            const block = protocolBlock(frames, 'rtcm3')
            if (!block.length) return
            const response = await this.request({
              type: 'stream-push',
              file: true,
              buffers: [block.buffer],
            })
            this.progress(summary.totalBytes, source.size, response.stats)
          },
          valid,
        )
      } else
        for await (const block of binaryBlocks(source, 0, source.size, valid)) {
          done += block.byteLength
          const response = await this.request({
            type: 'stream-push',
            file: true,
            buffers: [block.buffer],
          })
          this.progress(done, source.size, response.stats)
        }
      return (await this.request({ type: 'stream-stop', file: true, buffers: [] })).dataset!
    }
    // The RINEX WASM API takes complete files. Bound their aggregate allocation and transfer ownership.
    if (items.reduce((sum, item) => sum + item.sizeBytes, 0) > MAX_MATERIALIZED_BYTES)
      throw new Error('RINEX 文件合计超过 2 GiB')
    const buffers: ArrayBuffer[] = []
    for (const { source } of items)
      buffers.push((await readBytes(source, 0, source.size, valid)).buffer)
    return (await this.request({ type: 'decode', kind, buffers })).dataset!
  }
}
