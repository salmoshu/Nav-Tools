import { describe, expect, it, vi } from 'vitest'
import { readFileSync, statSync } from 'node:fs'
import { BLOCK_BYTES, readBytes, type BinarySource } from '@/core/file/BinarySource'
import { BinaryFileReader } from '../../electron/main/services/BinaryFileReader'
import { McapDocument } from '@/core/lidar/McapDocument'
import { GnssFileDecode } from '@/core/gnssraw/GnssFileDecode'

describe('bounded binary file reading', () => {
  it('fills short reads, caps block size, handles cancellation, and rejects premature EOF', async () => {
    const size = BLOCK_BYTES * 2 + 127
    const read = vi.fn(
      async (offset: number, length: number) =>
        new Uint8Array(Math.min(length, 700_000)).fill(offset % 251).buffer,
    )
    const source = { size, lastModified: 0, read }
    const loaded = await readBytes(source)
    expect(loaded.length).toBe(size)
    expect(loaded[700000]).toBe(700000 % 251)
    expect(Math.max(...read.mock.calls.map((c) => c[1]))).toBeLessThanOrEqual(BLOCK_BYTES)
    await expect(readBytes(source, 0, size, () => false)).rejects.toThrow(/取消/)
    await expect(readBytes({ ...source, read: async () => new ArrayBuffer(0) })).rejects.toThrow()
    await expect(readBytes(source, 0, size + 1)).rejects.toThrow()
  })
  it('limits native reads, rejects changed files and loads MCAP via ranges', async () => {
    const path = 'tests/fixtures/lidar/trace-selftest.mcap'
    const meta = statSync(path)
    const reader = new BinaryFileReader(1)
    const source: BinarySource = {
      size: meta.size,
      lastModified: meta.mtimeMs,
      read: (offset, length) => reader.read(path, offset, length, meta.mtimeMs),
    }
    await expect(reader.read(path, 0, BLOCK_BYTES + 1)).rejects.toThrow()
    await expect(reader.read(path, 0, 10, 0)).rejects.toThrow(/变更/)
    const [first, second] = await Promise.all([source.read(0, 4), source.read(4, 4)])
    expect(Buffer.concat([Buffer.from(first), Buffer.from(second)])).toEqual(
      readFileSync(path).subarray(0, 8),
    )
    const doc = await McapDocument.load(source)
    expect(doc.topicNames()).toEqual((await McapDocument.load(readFileSync(path))).topicNames())
  })
  it('waits for a worker acknowledgement before reading the next RTCM block', async () => {
    const size = BLOCK_BYTES * 3 + 17
    let pending = false
    const source = {
      size,
      lastModified: 0,
      read: vi.fn(async (_offset: number, n: number) => {
        expect(pending).toBe(false)
        return new ArrayBuffer(n)
      }),
    }
    const worker = {
      onmessage: undefined as undefined | ((m: unknown) => void),
      postMessage(
        { type, buffers }: { type: string; buffers: ArrayBuffer[] },
        transfer: ArrayBuffer[],
      ) {
        expect(buffers).toEqual(transfer)
        if (transfer.length) structuredClone(buffers, { transfer })
        pending = true
        queueMicrotask(() => {
          pending = false
          worker.onmessage?.({
            data: {
              type:
                type === 'stream-start'
                  ? 'stream-started'
                  : type === 'stream-stop'
                    ? 'done'
                    : 'block-done',
              dataset: { ok: true },
            },
          })
        })
      },
    }
    const decoder = new GnssFileDecode(worker as unknown as Worker, vi.fn())
    expect(
      await decoder.decode('rtcm', [
        { name: 'mock.rtcm', sizeBytes: size, source, head: new Uint8Array(0) },
      ]),
    ).toEqual({ ok: true })
    expect(source.read).toHaveBeenCalledTimes(4)
  })
})
