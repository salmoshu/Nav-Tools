// @vitest-environment node

import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { prepareStarRtkProfile } from '../../electron/main/services/StarRtkProfile'
import { readStarRtkOgRuntimeOptions } from '../../src/core/gnsslib/StarRtkOgConfig'

describe('StarRTK profile preparation', () => {
  let workspace: string
  let source: string
  let fallback: string
  const profile = '# keep formatting\r\nfuture: { models: [../models/a.bin, b.bin] }\r\n'

  beforeEach(async () => {
    workspace = await mkdtemp(path.join(os.tmpdir(), 'nav-tools-starrtk-profile-'))
    source = path.join(workspace, '配置 文件', 'original.yml')
    fallback = path.join(workspace, 'starrtk-og.yaml')
    await mkdir(path.dirname(source))
  })

  afterEach(async () => {
    if (
      path.dirname(workspace) !== path.resolve(os.tmpdir()) ||
      !path.basename(workspace).startsWith('nav-tools-starrtk-profile-')
    ) {
      throw new Error(`Unexpected test directory: ${workspace}`)
    }
    await rm(workspace, { recursive: true, force: true })
  })

  it('passes the original file straight through, including its BOM and unknown options', async () => {
    await writeFile(source, '\uFEFF' + profile)
    const prepared = await prepareStarRtkProfile(source, profile, fallback, 'postprocess')
    expect(prepared.path).toBe(source)
    await prepared.cleanup()
    expect(await readFile(source, 'utf8')).toBe('\uFEFF' + profile)
    expect(await readdir(workspace)).toEqual([path.basename(path.dirname(source))])
  })

  it('keeps edited profiles beside the source and cleans up only the owning run', async () => {
    await writeFile(source, profile)
    const edited = profile.replace('a.bin', 'c.bin')
    const [post, live] = await Promise.all([
      prepareStarRtkProfile(source, edited, fallback, 'postprocess'),
      prepareStarRtkProfile(source, edited, fallback, 'realtime'),
    ])
    expect(post.path).not.toBe(live.path)
    for (const result of [post, live]) {
      expect(path.dirname(result.path)).toBe(path.dirname(source))
      expect(path.extname(result.path)).toBe('.yaml')
      expect(await readFile(result.path, 'utf8')).toBe(edited)
    }
    await post.cleanup()
    await expect(readFile(post.path)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(live.path, 'utf8')).toBe(edited)
    await live.cleanup()
    expect(await readdir(path.dirname(source))).toEqual([path.basename(source)])
    expect(await readFile(source, 'utf8')).toBe(profile)
  })

  it('keeps the original base directory if only the saved copy was removed', async () => {
    const prepared = await prepareStarRtkProfile(source, profile, fallback, 'realtime')
    expect(path.dirname(prepared.path)).toBe(path.dirname(source))
    expect(await readFile(prepared.path, 'utf8')).toBe(profile)
    await prepared.cleanup()
    expect(await readdir(path.dirname(source))).toEqual([])
  })

  it('does not silently relocate relative paths when the source directory is missing', async () => {
    const missing = path.join(workspace, 'missing', 'config.yml')
    await expect(prepareStarRtkProfile(missing, profile, fallback, 'postprocess')).rejects.toThrow(
      '另存到可写目录',
    )
    await expect(readFile(fallback)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it.each(['postprocess', 'realtime'] as const)(
    'resolves only the active %s input paths for unsaved profiles',
    async (scope) => {
      const content = [
        'postprocess:',
        '  inputs: { rover: rover.obs }',
        'realtime:',
        '  streams: { inpstr1-type: file, inpstr1-path: rover.rtcm3 }',
      ].join('\n')
      const prepared = await prepareStarRtkProfile(undefined, content, fallback, scope)
      expect(prepared.path).toBe(fallback)
      const yaml = await readFile(fallback, 'utf8')
      expect(readStarRtkOgRuntimeOptions(yaml, 'postprocess').rover).toBe(
        scope === 'postprocess' ? path.resolve('rover.obs') : 'rover.obs',
      )
      expect(readStarRtkOgRuntimeOptions(yaml, 'realtime')['inpstr1-path']).toBe(
        scope === 'realtime' ? path.resolve('rover.rtcm3') : 'rover.rtcm3',
      )
      await prepared.cleanup()
      await expect(readFile(fallback)).rejects.toMatchObject({ code: 'ENOENT' })
    },
  )

  it('never overwrites or deletes an existing fallback file', async () => {
    await writeFile(fallback, 'unrelated')
    await expect(prepareStarRtkProfile('', '{}', fallback, 'realtime')).rejects.toMatchObject({
      code: 'EEXIST',
    })
    expect(await readFile(fallback, 'utf8')).toBe('unrelated')
  })
})
