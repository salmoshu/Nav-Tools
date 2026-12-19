// @vitest-environment node
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { BinaryFileReader } from '../../electron/main/services/BinaryFileReader'
import {
  MixedFileExport,
  type MixedExportRequest,
} from '../../electron/main/services/MixedFileExport'
import { calculateNmeaChecksum } from '@/core/data/NmeaStreamParser'
import { crc24q } from '@/core/gnssraw/RtcmFileAccess'

const body = '$GNGGA,013000,3100.000,N,12100.000,E,4,18,0.9,5.0,M,10.0,M,,'
const sentence = Buffer.from(body + '*' + calculateNmeaChecksum(body) + '\r\n')
const frame = Buffer.concat([
  Buffer.from([211, 0, 2 + sentence.length, 0x43, 0x50]),
  sentence,
  Buffer.alloc(3),
])
frame.writeUIntBE(crc24q(frame, 0, frame.length - 3), frame.length - 3, 3)
const count = 9000
const original = Buffer.concat(Array(count).fill(Buffer.concat([sentence, frame])))
let folder: string
let source: string
let target: string
let request: MixedExportRequest
beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), 'nav-test-split-'))
  await mkdir(path.join(folder, 'raw'))
  await mkdir(path.join(folder, 'parsed'))
  source = path.join(folder, 'raw', 'mixed.nmea&rtcm')
  target = path.join(folder, 'parsed', 'mixed.nmea')
  await writeFile(source, original)
  request = {
    file: source,
    size: original.length,
    kind: 'nmea',
    expectedBytes: count * sentence.length,
    lastModified: (await stat(source)).mtimeMs,
  }
})
afterEach(async () => {
  if (
    path.dirname(folder) !== path.resolve(tmpdir()) ||
    !path.basename(folder).startsWith('nav-test-split-')
  )
    throw new Error('测试路径无效')
  await rm(folder, { recursive: true, force: true, maxRetries: 3 })
})

it('分块拆出两种帧，跨界和载荷中嵌套的 NMEA 不影响结果', async () => {
  const reader = new BinaryFileReader()
  const read = vi.spyOn(reader, 'read')
  const exporter = new MixedFileExport(reader)
  const save = async (file: string) => file
  expect(await exporter.save(1, request, save)).toEqual({
    path: target,
    bytes: sentence.length * count,
  })
  const binary = path.join(folder, 'parsed', 'mixed.rtcm3')
  expect(
    await exporter.save(
      1,
      { ...request, kind: 'rtcm3', expectedBytes: count * frame.length },
      save,
    ),
  ).toEqual({ path: binary, bytes: frame.length * count })
  expect(read.mock.calls.length).toBeGreaterThan(6)
  expect(Math.max(...read.mock.calls.map((call) => Number(call[2])))).toBeLessThanOrEqual(
    256 * 1024,
  )
  expect((await readFile(source)).equals(original)).toBe(true)
  expect((await readFile(target)).equals(Buffer.concat(Array(count).fill(sentence)))).toBe(true)
  expect((await readFile(binary)).equals(Buffer.concat(Array(count).fill(frame)))).toBe(true)
}, 30000)

it('保留已有源文件和用户指定的同名文件，输入变化或长度异常时无半成品', async () => {
  const exporter = new MixedFileExport()
  await expect(exporter.save(1, request, async () => source)).rejects.toThrow('已存在')
  expect((await readFile(source)).equals(original)).toBe(true)
  await expect(
    exporter.save(1, { ...request, lastModified: 0 }, async () => target),
  ).rejects.toThrow('已变化')
  await expect(
    exporter.save(1, { ...request, expectedBytes: 1 }, async () => target),
  ).rejects.toThrow('长度')
  await expect(stat(target)).rejects.toMatchObject({ code: 'ENOENT' })
  await writeFile(target, 'keep')
  await expect(exporter.save(1, request, async () => target)).rejects.toThrow('已存在')
  expect(await readFile(target, 'utf8')).toBe('keep')
  const dialog = vi.fn(async () => undefined)
  expect(await exporter.save(1, request, dialog)).toBeUndefined()
  expect(dialog).toHaveBeenCalledTimes(1)
})

it('退出等待未完成的文件读取，清理本次写出的片段，其他窗口不能取消当前导出', async () => {
  const reader = new BinaryFileReader()
  const read = reader.read.bind(reader)
  let release!: () => void
  vi.spyOn(reader, 'read').mockImplementation(async (...args) => {
    if (Number(args[1]) > 0)
      await new Promise<void>((resolve) => {
        release = resolve
      })
    return read(...args)
  })
  const exporter = new MixedFileExport(reader)
  const job = exporter.save(5, request, async () => target)
  exporter.cancel(6)
  await vi.waitFor(() => expect(typeof release).toBe('function'), { timeout: 8000 })
  expect((await stat(target)).size).toBeGreaterThan(0)
  await expect(exporter.save(5, request, async () => target)).rejects.toThrow('无法启动')
  const shutdown = exporter.shutdown()
  release()
  await shutdown
  expect(await job).toBeUndefined()
  await expect(stat(target)).rejects.toMatchObject({ code: 'ENOENT' })
  expect((await readFile(source)).equals(original)).toBe(true)
}, 15000)
