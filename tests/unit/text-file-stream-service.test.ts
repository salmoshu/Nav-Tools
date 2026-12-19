import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { TextFileStreamService as MainTextFileStreamService } from '../../electron/main/services/TextFileStreamService'
import {
  TextFileStreamService as RendererTextFileStreamService,
  streamFileContent,
  guardedTextReader,
} from '@/core/file/TextFileStreamService'
import type { IpcListener, IpcTransport } from '@/core/platform/IpcTransport'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

describe('main TextFileStreamService', () => {
  it('pulls a large UTF-8 file in bounded chunks without splitting characters', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'nav-tools-text-stream-'))
    temporaryDirectories.push(directory)
    const filePath = path.join(directory, 'capture.log')
    const content = `${'A'.repeat(1024 * 1024 - 1)}中文\n${'B'.repeat(128 * 1024)}`
    await writeFile(filePath, content, 'utf8')

    const service = new MainTextFileStreamService()
    await service.start(7, { path: filePath, requestId: 'request-1' })
    const chunks: string[] = []
    let done = false
    while (!done) {
      const chunk = await service.read(7, 'request-1')
      chunks.push(chunk.data)
      done = chunk.done
    }

    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.join('')).toBe(content)
  })
})

describe('renderer TextFileStreamService', () => {
  it('stops native reads and closes the handle when the source is superseded', async () => {
    let current = true
    const calls: string[] = []
    const service = new RendererTextFileStreamService({
      invoke: async <T>(channel: string) => {
        calls.push(channel)
        if (channel === 'text-file-stream-read') {
          current = false
          return { data: 'obsolete', processedBytes: 8, totalBytes: 100, done: false } as T
        }
        return undefined as T
      },
      send: () => {},
      on: () => () => {},
    })
    const read = guardedTextReader(
      (onChunk, onProgress) => service.read('a.log', { onChunk, onProgress }),
      () => current,
    )
    await expect(
      read(
        () => {
          throw new Error('leaked a row')
        },
        () => {},
      ),
    ).rejects.toThrow(/取消/)
    expect(calls).toEqual([
      'text-file-stream-open',
      'text-file-stream-read',
      'text-file-stream-close',
    ])
  })

  it('decodes split UTF-8 on browser slices, keeping the BOM for byte-position tags', async () => {
    const text = '\uFEFF' + 'x'.repeat(128 * 1024 - 4) + '中文🌄'
    const file = new File([text], 'sample.log')
    const chunks: string[] = []
    const progress: number[] = []
    await streamFileContent(
      file,
      (chunk) => chunks.push(chunk),
      (value) => progress.push(value),
      true,
    )
    expect(chunks.join('')).toBe(text)
    expect(progress).toHaveLength(2)
    expect(progress.at(-1)).toBe(100)
  })

  it('reports progress while pulling chunks through IPC', async () => {
    const responses = [
      { data: 'first', processedBytes: 5, totalBytes: 10, done: false },
      { data: 'second', processedBytes: 10, totalBytes: 10, done: true },
    ]
    const ipc: IpcTransport = {
      invoke: async <T>(channel: string) => {
        if (channel === 'text-file-stream-read') return responses.shift() as T
        return undefined as T
      },
      send: () => undefined,
      on: (_channel: string, _listener: IpcListener) => () => undefined,
    }
    const data: string[] = []
    const progress: number[] = []

    await new RendererTextFileStreamService(ipc).read('C:\\capture.log', {
      onChunk: (chunk) => data.push(chunk),
      onProgress: (value) => progress.push(value),
    })

    expect(data).toEqual(['first', 'second'])
    expect(progress).toEqual([50, 100])
  })
})
