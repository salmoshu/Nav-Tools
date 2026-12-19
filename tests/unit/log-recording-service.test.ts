// @vitest-environment node

import { mkdtemp, readFile, rm, writeFile, readdir } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildTextTimeline } from '@/core/file/TextEpochStore'
import {
  FilePlaybackService,
  parseRtklibTimeTag,
} from '../../electron/main/services/FilePlaybackService'
import {
  createRtklibTimeTagHeader,
  LogRecordingService,
} from '../../electron/main/services/LogRecordingService'

const tempDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    tempDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

describe('LogRecordingService', () => {
  it.each(['', '.tag'])(
    'prevents overwriting an existing capture or its sidecar (%s)',
    async (suffix) => {
      const dir = await mkdtemp(path.join(os.tmpdir(), 'nav-tools-preserve-'))
      tempDirectories.push(dir)
      const file = path.join(dir, 'existing.log')
      await writeFile(file + suffix, 'preserved')
      const service = new LogRecordingService()
      await expect(service.start(1, file, { isDestroyed: () => false, send() {} })).rejects.toThrow(
        /已存在/,
      )
      expect(await readFile(file + suffix, 'utf8')).toBe('preserved')
      expect(await readdir(dir)).toEqual(['existing.log' + suffix])
      await service.start(1, path.join(dir, 'new.log'), { isDestroyed: () => false, send() {} })
      await service.stopAll()
    },
  )

  it('captures binary bytes in arrival order, regardless of display encoding or caller buffer reuse', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'nav-tools-binary-'))
    tempDirectories.push(directory)
    const filePath = path.join(directory, 'capture.rtcm3')
    const service = new LogRecordingService()
    await service.start(1, filePath, { isDestroyed: () => false, send() {} })
    const input = new Uint8Array([0x41, 0xff, 0x42, 0, 0xd3, 0x80])
    service.write(1, input)
    input.fill(0)
    service.write(2, Buffer.from('other window'))
    await Promise.all([service.stop(1), service.stopAll()])
    expect([...(await readFile(filePath))]).toEqual([0x41, 0xff, 0x42, 0, 0xd3, 0x80])
  })

  it('replays the receive clock, even when all disk writes happen after all packets arrive', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'nav-tools-roundtrip-'))
    tempDirectories.push(directory)
    const filePath = path.join(directory, 'capture.log')
    let clock = 100
    const service = new LogRecordingService(() => clock)
    await service.start(1, filePath, { isDestroyed: () => false, send() {} })
    for (const [elapsed, line] of [
      [0, '甲\r\n'],
      [1000, 'b\n'],
      [3000, 'c\n'],
    ] as const) {
      clock = 100 + elapsed
      service.write(1, Buffer.from(line))
    }
    clock = 60_000
    await service.stop(1)
    const checkpoints = await new FilePlaybackService().readCheckpoints({ path: filePath })
    const { store } = buildTextTimeline(await readFile(filePath, 'utf8'), {
      parser: 'raw',
      sampleIntervalMs: 1,
      isCsv: false,
      checkpoints: checkpoints!,
    })
    expect([0, 1, 2].map((i) => store.getElapsedTime(i))).toEqual([0, 1000, 3000])
  })

  it('creates the same RTKLIB time-tag header used by Nav-Bridge', () => {
    const header = createRtklibTimeTagHeader(1_700_000_000_123)

    expect(header).toHaveLength(76)
    expect(header.subarray(0, 14).toString('ascii')).toBe('TIMETAG RTKLIB')
    expect(header.readUInt32LE(60)).toBe(1_700_000_000_123 >>> 0)
    expect(header.readUInt32LE(64)).toBe(Math.floor(1_700_000_000_123 / 1000))
    expect(header.readDoubleLE(68)).toBe(0)
  })

  it('writes a data log and cumulative byte positions to its sibling tag file', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'nav-tools-recording-'))
    tempDirectories.push(directory)
    const filePath = path.join(directory, 'capture.log')
    const statuses: string[] = []
    const sender = {
      isDestroyed: () => false,
      send(channel: string, payload: unknown) {
        if (channel === 'log-recording-status') {
          statuses.push((payload as { state: string }).state)
        }
      },
    }
    const service = new LogRecordingService()

    await service.start(1, filePath, sender)
    service.write(1, 'ab')
    service.write(1, '中文')
    await service.stop(1)

    expect(await readFile(filePath, 'utf8')).toBe('ab中文')
    const entries = parseRtklibTimeTag(await readFile(`${filePath}.tag`), 4)
    expect(entries.map((entry) => entry.position)).toEqual([2, 8])
    expect(entries[1].tick).toBeGreaterThanOrEqual(entries[0].tick)
    expect(statuses).toEqual(['recording', 'stopped'])
  })
})
