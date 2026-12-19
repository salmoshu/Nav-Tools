// @vitest-environment node

import { EventEmitter } from 'node:events'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { WebContents } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RtkPostService } from '../../electron/main/services/RtkPostService'
import { RtkNaviService } from '../../electron/main/services/RtkNaviService'
import { createDefaultRtkNaviSettings } from '../../src/core/gnsslib/RtkNavi'
import {
  buildStarRtkPostConfig,
  createDefaultRtkPostSettings,
} from '../../src/core/gnsslib/RtkPost'
import { parseStarRtkOgConfig } from '../../src/core/gnsslib/StarRtkOgConfig'

const executable = process.env.STARRTK_OG_EXECUTABLE
const dataset = process.env.STARRTK_OG_DATASET
const mbProfile = dataset && path.join(path.dirname(dataset), 'config', 'movingbase-pos.yaml')
const directories: string[] = []

async function nativeProfileFixture(id: number, yaml: string) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'nav-tools-og-integration-'))
  directories.push(directory)
  const profilePath = path.join(directory, 'native.yaml')
  await writeFile(profilePath, yaml)
  const sender = Object.assign(new EventEmitter(), {
    id,
    isDestroyed: () => false,
    send: vi.fn(),
  }) as unknown as WebContents
  const args: string[] = []
  const launch = ((file: string, argv: string[], options: object) => {
    args.push(...argv)
    return spawn(file, argv, options)
  }) as typeof spawn
  const checkProfile = async () => {
    expect(args).toContain('-k')
    expect(args[args.indexOf('-k') + 1]).toBe(profilePath)
    expect(await readFile(profilePath, 'utf8')).toBe(yaml)
  }
  return { directory, profilePath, sender, args, launch, checkProfile }
}

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => {
      const target = path.resolve(directory)
      if (
        path.dirname(target) !== path.resolve(os.tmpdir()) ||
        !path.basename(target).startsWith('nav-tools-og-integration-')
      ) {
        throw new Error(`Unexpected test directory: ${target}`)
      }
      return rm(target, { recursive: true, force: true })
    }),
  )
})

describe.skipIf(!executable || !dataset)('StarRTK-OG native integration', () => {
  describe.skipIf(!mbProfile || !existsSync(mbProfile))('2.0.10 Moving Base', () => {
    it.each(['mb.pos', 'mb.csv', 'csv'] as const)(
      'previews native post %s through the POS channel',
      async (suffix) => {
        const fixture = await nativeProfileFixture(913, await readFile(mbProfile!, 'utf8'))
        const outputPath = path.join(fixture.directory, 'pair.' + suffix)
        const defaults = createDefaultRtkPostSettings()
        const result = await new RtkPostService(fixture.launch).run(fixture.sender, {
          ...defaults,
          runId: 'og-mb-post',
          engine: 'starrtk',
          executablePath: executable!,
          starRtkConfigPath: mbProfile,
          outputPath,
          starRtkUseProfileFormat: suffix !== 'csv',
          starRtkParameters: suffix === 'mb.csv' ? { 'out-fieldsep': ',' } : {},
          options: {
            ...defaults.options,
            outputFormat: suffix === 'csv' ? 'moving-base-csv' : 'llh',
          },
        })
        expect(result.error).toBeUndefined()
        expect(result.solution?.format).toBe('rtklib-pos')
        const rows = (await readFile(outputPath, 'utf8'))
          .split(/\r?\n/)
          .filter((s) => /^2311[ ,]/.test(s))
        expect(rows.length).toBeGreaterThan(0)
        expect(result.solution?.epochs).toBe(rows.length)
        expect(rows[0].split(suffix === 'mb.pos' ? /\s+/ : ',')).toHaveLength(
          suffix === 'csv' ? 27 : 36,
        )
        if (suffix !== 'csv') {
          const qualities = rows.map((row) => row.split(suffix === 'mb.pos' ? /\s+/ : ',')[27])
          expect(result.solution?.fixed).toBe(qualities.filter((q) => q === '1').length)
          expect(result.solution?.float).toBe(qualities.filter((q) => q === '2').length)
          expect(result.solution?.single).toBe(qualities.filter((q) => q === '5').length)
        }
      },
      30_000,
    )

    it.each(['mb.pos', 'mb.csv', 'csv', 'nmea'] as const)(
      'follows RTCM output %s and counts real positions',
      async (suffix) => {
        const fixture = await nativeProfileFixture(914, await readFile(mbProfile!, 'utf8'))
        const service = new RtkNaviService(fixture.directory, fixture.launch)
        try {
          const status = await service.start(fixture.sender, {
            ...createDefaultRtkNaviSettings(),
            runId: 'og-mb-live',
            engine: 'starrtk',
            executablePath: executable!,
            starRtkConfigPath: mbProfile,
            starRtkSolutionFormat: suffix,
            starRtkReference: { week: 2311, secondsOfWeek: 207411 },
            inputs: ['rover', 'base'].map((name) => ({
              type: 'file',
              enabled: true,
              format: 'rtcm3',
              timeTag: false,
              replaySpeed: 1,
              path: path.join(path.dirname(dataset!), 'tests', 'data', 'rtcm', name + '.rtcm3'),
            })),
          })
          expect(status.outputPath.endsWith('.' + suffix)).toBe(true)
          await vi.waitFor(
            () =>
              expect(fixture.sender.send).toHaveBeenCalledWith(
                'rtknavi-status',
                expect.objectContaining({ state: 'stopped' }),
              ),
            { timeout: 10_000 },
          )
          const messages = vi
            .mocked(fixture.sender.send)
            .mock.calls.filter(([channel]) => channel === 'rtknavi-solution')
          const last = messages.at(-1)?.[1]
          expect(last?.epochs).toBe(3)
          expect(last.solution.latitude).toBeCloseTo(39.98, 2)
          expect(last.solution.longitude).toBeCloseTo(116.48, 2)
          expect(last.solution.satellites).toEqual(suffix === 'csv' ? null : 12)
          expect(last.solution.quality).toBe(suffix === 'csv' ? -1 : 2)
          if (suffix === 'nmea') {
            const text = messages.flatMap(([, batch]) => batch.records).join('\n')
            expect(text.match(/\$..GGA,/g)).toHaveLength(3)
            expect(text.match(/\$..THS,,V/g)).toHaveLength(3)
            expect(text).not.toContain('HDT,')
          }
        } finally {
          await service.stop(fixture.sender.id)
        }
      },
      20_000,
    )
  })

  it('loads the full generated workspace preset with the native YAML parser', async () => {
    const source = buildStarRtkPostConfig({
      ...createDefaultRtkPostSettings(),
      engine: 'starrtk',
      starRtkParameters: { 'pos3-spp-mode': 'rwls', 'pos3-spp-frequency': 'multi' },
    })
    const fixture = await nativeProfileFixture(906, source)
    const version = execFileSync(executable!, ['post', '-k', fixture.profilePath, '--version'], {
      encoding: 'utf8',
      windowsHide: true,
      cwd: fixture.directory,
    })
    expect(version).toContain('StarRTK-OG')
  })

  it('runs postprocessing directly from a native profile with relative input and output paths', async () => {
    const fixture = await nativeProfileFixture(
      904,
      `# Native SPP profile
positioning:
  pos1-posmode: single
observations:
  pos1-navsys: 45
spp:
  pos3-spp-mode: ekf
  pos3-spp-frequency: single
  pos3-doppler-cn0-weighting: "on"
output:
  out-solformat: nmea
postprocess:
  inputs:
    rover: rover.obs
    navigation: rover.nav
    solution: solution.nmea
    start: "2024/04/23 09:36:51"
    end: "2024/04/23 09:37:11"
`,
    )
    for (const name of ['rover.obs', 'rover.nav']) {
      await copyFile(
        path.join(dataset!, `202404231726.${name}`),
        path.join(fixture.directory, name),
      )
    }
    const defaults = createDefaultRtkPostSettings()
    const result = await new RtkPostService(fixture.launch).run(fixture.sender, {
      ...defaults,
      runId: 'og-native-post-profile',
      engine: 'starrtk',
      executablePath: executable!,
      starRtkConfigPath: fixture.profilePath,
      options: { ...defaults.options, outputFormat: 'nmea' },
    })
    expect(result.error).toBeUndefined()
    expect(result.ok).toBe(true)
    await fixture.checkProfile()
    expect(fixture.args).toEqual(['post', '-k', fixture.profilePath, '-o', expect.any(String)])
    expect(result.solution?.format).toBe('nmea')
    expect(result.solution?.epochs).toBeGreaterThan(0)
    expect(result.solution?.epochs).toBeLessThanOrEqual(21)
    const outputPath = path.join(fixture.directory, 'solution.nmea')
    expect(result.outputPath).toBe(outputPath)
    expect(await readFile(outputPath, 'utf8')).toMatch(/^\$[A-Z]{2}GGA,/m)
  }, 120_000)

  it('replays a native RTCM profile without duplicating its configured file output', async () => {
    const fixture = await nativeProfileFixture(
      905,
      `realtime:
  positioning:
    pos1-posmode: kinematic
  output:
    out-solformat: llh
  streams:
    inpstr1-type: file
    inpstr1-format: rtcm3
    inpstr1-path: rover.rtcm3
    inpstr2-type: file
    inpstr2-format: rtcm3
    inpstr2-path: base.rtcm3
    outstr1-type: file
    outstr1-format: llh
    outstr1-path: live.pos
  server:
    reference-week: 2311
    reference-sow: 207411
`,
    )
    const data = path.join(path.dirname(dataset!), 'tests', 'data', 'rtcm')
    for (const name of ['rover.rtcm3', 'base.rtcm3']) {
      await copyFile(path.join(data, name), path.join(fixture.directory, name))
    }
    const outputPath = path.join(fixture.directory, 'live.pos')
    const service = new RtkNaviService(fixture.directory, fixture.launch)
    try {
      await service.start(fixture.sender, {
        ...createDefaultRtkNaviSettings(),
        runId: 'og-native-rtcm-profile',
        engine: 'starrtk',
        executablePath: executable!,
        starRtkConfigPath: fixture.profilePath,
        inputs: [],
        outputPath,
      })
      expect(fixture.args).not.toContain('-o')
      await vi.waitFor(
        () =>
          expect(fixture.sender.send).toHaveBeenCalledWith(
            'rtknavi-status',
            expect.objectContaining({ state: 'stopped' }),
          ),
        { timeout: 10_000 },
      )
      await fixture.checkProfile()
      expect(await readFile(outputPath, 'utf8')).toMatch(/^2311\s+207411\.000\s/m)
      expect(fixture.sender.send).toHaveBeenCalledWith(
        'rtknavi-solution',
        expect.objectContaining({ epochs: 3 }),
      )
    } finally {
      await service.stop(fixture.sender.id)
    }
  }, 20_000)

  it.each([
    { format: 'llh', single: false },
    { format: 'nmea', single: false },
    { format: 'llh', single: true },
  ] as const)(
    'runs YAML postprocessing ($format, single $single)',
    async ({ format, single }) => {
      const directory = await mkdtemp(path.join(os.tmpdir(), 'nav-tools-og-integration-'))
      directories.push(directory)
      const configRoot = path.join(path.dirname(dataset!), 'config')
      const configPath = existsSync(path.join(configRoot, 'og', 'default.yaml'))
        ? path.join(configRoot, 'og', 'default.yaml')
        : path.join(configRoot, 'default.yaml')
      const source = await readFile(configPath, 'utf8')
      const sender = Object.assign(new EventEmitter(), {
        id: 902,
        isDestroyed: () => false,
        send: () => undefined,
      }) as unknown as WebContents
      const outputPath = path.join(directory, format === 'nmea' ? 'rover.nmea' : 'rover.pos')
      const roverObsPath = path.join(dataset!, '202404231726.rover.obs')
      const baseObsPath = path.join(dataset!, '202404231726.base.obs')
      const navigation = path.join(dataset!, '202404231726.rover.nav')
      let effectiveConfig = ''
      const spawnWithConfigCapture = ((file: string, args: string[], options: object) => {
        const config = args[args.indexOf('-k') + 1]
        expect(path.extname(config)).toBe('.yaml')
        effectiveConfig = readFileSync(config, 'utf8')
        const expected = [roverObsPath, ...(single ? [] : [baseObsPath]), navigation]
        expect(args.slice(-expected.length)).toEqual(expected)
        return spawn(file, args, options)
      }) as typeof spawn
      const defaults = createDefaultRtkPostSettings()
      const result = await new RtkPostService(spawnWithConfigCapture).run(sender, {
        ...defaults,
        runId: 'og-native-integration',
        engine: 'starrtk',
        executablePath: executable!,
        roverObsPath,
        baseObsPath: single ? '' : baseObsPath,
        navPaths: [navigation],
        outputPath,
        starRtkConfigPath: configPath,
        starRtkConfigContent: source,
        starRtkParameters: single ? { 'pos1-posmode': 'single', 'pos3-spp-mode': 'ekf' } : {},
        options: {
          ...defaults.options,
          outputFormat: format,
          startTime: '2024-04-23T09:36:51',
          endTime: '2024-04-23T09:37:11',
        },
      })

      expect(result.error).toBeUndefined()
      expect(result.ok).toBe(true)
      expect(result.solution?.epochs).toBeGreaterThan(0)
      expect(result.solution?.epochs).toBeLessThanOrEqual(21)
      expect(result.solution?.format).toBe(format === 'nmea' ? 'nmea' : 'rtklib-pos')
      expect(parseStarRtkOgConfig(effectiveConfig, 'postprocess')).toMatchObject({
        'pos1-posmode': single ? 'single' : 'kinematic',
        'out-solformat': format,
      })
      if (single) expect(result.solution?.single).toBe(result.solution?.epochs)
      const output = await readFile(outputPath, 'utf8')
      if (format === 'nmea') expect(output).toMatch(/^\$[A-Z]{2}GGA,/m)
      else expect(output).toMatch(/^2024\/04\/23 09:3[67]/m)
    },
    120_000,
  )

  it.each([false, true])(
    'replays native RTCM3 with YAML (single %s)',
    async (single) => {
      const directory = await mkdtemp(path.join(os.tmpdir(), 'nav-tools-og-integration-'))
      directories.push(directory)
      const fixture = path.join(path.dirname(dataset!), 'tests', 'data', 'rtcm')
      const sender = Object.assign(new EventEmitter(), {
        id: 903,
        isDestroyed: () => false,
        send: vi.fn(),
      }) as unknown as WebContents
      const outputPath = path.join(directory, 'live.pos')
      const service = new RtkNaviService(directory)
      const rover = path.join(fixture, 'rover.rtcm3')
      const base = path.join(fixture, 'base.rtcm3')
      const standalone = path.join(directory, 'standalone.rtcm3')
      const profilePath = path.join(directory, 'live.yml')
      if (single) {
        const baseData = await readFile(base)
        const navigation = []
        for (let offset = 0; offset + 6 <= baseData.length;) {
          const end = offset + 6 + ((baseData[offset + 1] & 3) << 8) + baseData[offset + 2]
          const message = (baseData[offset + 3] << 4) | (baseData[offset + 4] >> 4)
          if (message === 1019 || message === 1046) navigation.push(baseData.subarray(offset, end))
          offset = end
        }
        await writeFile(standalone, Buffer.concat([...navigation, await readFile(rover)]))
        await writeFile(
          profilePath,
          [
            'realtime:',
            '  positioning: { pos1-posmode: single }',
            '  spp: { pos3-spp-mode: ekf }',
            '  streams: { inpstr1-type: file, inpstr1-format: rtcm3, inpstr1-path: standalone.rtcm3 }',
            '  server: { reference-week: 2311, reference-sow: 207411 }',
            '',
          ].join('\n'),
        )
      }
      try {
        await service.start(sender, {
          ...createDefaultRtkNaviSettings(),
          runId: 'og-native-rtcm-integration',
          engine: 'starrtk',
          executablePath: executable!,
          outputPath,
          starRtkReference: single ? undefined : { week: 2311, secondsOfWeek: 207411 },
          starRtkConfigPath: single ? profilePath : undefined,
          inputs: (single ? [] : [rover, base]).map((streamPath) => ({
            enabled: true,
            type: 'file',
            format: 'rtcm3',
            path: streamPath,
            timeTag: false,
            replaySpeed: 1,
          })),
        })
        await vi.waitFor(
          () =>
            expect(sender.send).toHaveBeenCalledWith(
              'rtknavi-status',
              expect.objectContaining({ state: 'stopped' }),
            ),
          { timeout: 10_000 },
        )
        expect(await readFile(outputPath, 'utf8')).toMatch(/^2311\s+207411\.000\s/m)
        expect(sender.send).toHaveBeenCalledWith(
          'rtknavi-solution',
          expect.objectContaining({
            epochs: 3,
            solution: expect.objectContaining({
              time: '2024/04/23 09:36:53.000',
              ...(single ? { quality: 5 } : {}),
            }),
          }),
        )
      } finally {
        await service.stop(sender.id)
      }
    },
    20_000,
  )
})
