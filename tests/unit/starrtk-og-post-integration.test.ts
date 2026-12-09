// @vitest-environment node

import { EventEmitter } from 'node:events'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { WebContents } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RtkPostService } from '../../electron/main/services/RtkPostService'
import { RtkNaviService } from '../../electron/main/services/RtkNaviService'
import { createDefaultRtkNaviSettings } from '../../src/core/gnsslib/RtkNavi'
import { createDefaultRtkPostSettings } from '../../src/core/gnsslib/RtkPost'
import { parseStarRtkOgConfig } from '../../src/core/gnsslib/StarRtkOgConfig'

const executable = process.env.STARRTK_OG_EXECUTABLE
const dataset = process.env.STARRTK_OG_DATASET
const directories: string[] = []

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
  it.each([
    { format: 'llh', single: false }, { format: 'nmea', single: false }, { format: 'llh', single: true },
  ] as const)(
    'runs YAML postprocessing ($format, single $single)',
    async ({ format, single }) => {
      const directory = await mkdtemp(path.join(os.tmpdir(), 'nav-tools-og-integration-'))
      directories.push(directory)
      const configPath = path.join(path.dirname(dataset!), 'config', 'og', 'default.yaml')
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
        'pos1-posmode': single ? 'single' : 'kinematic', 'out-solformat': format,
      })
      if (single) expect(result.solution?.single).toBe(result.solution?.epochs)
      const output = await readFile(outputPath, 'utf8')
      if (format === 'nmea') expect(output).toMatch(/^\$[A-Z]{2}GGA,/m)
      else expect(output).toMatch(/^2024\/04\/23 09:3[67]/m)
    },
    120_000,
  )

  it.each([false, true])('replays native RTCM3 with YAML (single %s)', async (single) => {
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
      await writeFile(profilePath, [
        'realtime:',
        '  positioning: { pos1-posmode: single }',
        '  spp: { pos3-spp-mode: ekf }',
        '  streams: { inpstr1-type: file, inpstr1-format: rtcm3, inpstr1-path: standalone.rtcm3 }',
        '  server: { reference-week: 2311, reference-sow: 207411 }',
        '',
      ].join('\n'))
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
            time: '2024/04/23 09:36:53.000', ...(single ? { quality: 5 } : {}),
          }),
        }),
      )
    } finally {
      await service.stop(sender.id)
    }
  }, 20_000)
})
