import { describe, expect, it } from 'vitest'
import {
  isStarRtkOgExecutable,
  mergeStarRtkOgConfig,
  mergeStarRtkOgRuntimeOptions,
  parseStarRtkOgConfig,
  readStarRtkOgRuntimeOptions,
  rebaseStarRtkOgConfig,
  restoreStarRtkOgConfigContent,
  starRtkIsSinglePoint,
} from '@/core/gnsslib/StarRtkOgConfig'
import {
  buildRtkPostArgs,
  createDefaultRtkPostSettings,
  rtkPostRequiresBase,
} from '@/core/gnsslib/RtkPost'
import { buildStarRtkRtcmArgs, createDefaultRtkNaviSettings } from '@/core/gnsslib/RtkNavi'

describe('StarRTK-OG YAML configuration', () => {
  it('preserves comments and inactive scopes when editing grouped settings', () => {
    const source = `# shared profile
positioning:
  pos1-posmode: kinematic
models:
  pos1-posopt3: off # retained native field
spp:
  pos3-snrmask_L1: 15
realtime:
  positioning: { pos1-posmode: single }
  spp: { pos3-spp-mode: ekf }
postprocess:
  ambiguity: { pos2-gloarmode: off }
`
    const parameters = parseStarRtkOgConfig(source)
    expect(parameters['pos1-posmode']).toBe('kinematic')
    expect(parameters['pos1-posopt3']).toBeUndefined()
    expect(starRtkIsSinglePoint(parseStarRtkOgConfig(source, 'realtime'))).toBe(true)
    const merged = mergeStarRtkOgConfig(source, { ...parameters, 'pos3-snrmask_L1': '18' })
    expect(merged).toContain('# shared profile')
    expect(merged).toContain('pos1-posopt3: off # retained native field')
    expect(parseStarRtkOgConfig(merged)['pos3-snrmask_L1']).toBe('18')
    expect(parseStarRtkOgConfig(merged, 'realtime')).toMatchObject({
      'pos1-posmode': 'single',
      'pos3-spp-mode': 'ekf',
      'pos3-snrmask_L1': '15',
    })
  })

  it('uses OG defaults and exposes additional OG parameters', () => {
    const config = mergeStarRtkOgConfig('', {})
    expect(parseStarRtkOgConfig(config)).toMatchObject({
      'pos1-frequency': 'l1+l2+l5',
      'pos1-elmask': '25',
      'pos1-posopt5': 'off',
      'pos1-sateph': 'brdc',
      'pos2-gloarmode': 'off',
      'pos2-rejionno': '1',
      'pos3-spp-mode': 'ekf',
      'pos3-snrmask_L1': '15',
      'pos2-snrmask_L1': '35',
      'pos2-snrmask_b': 'on',
      'out-nmeagst': 'off',
      'misc-bds-l1': 'b1i',
      'stats-prnaccelh': '3',
      'stats-prnaccelv': '1',
    })
    expect(config).not.toContain('pos2-rejphase')
    expect(config).not.toContain('stats-eratio6')
    expect(config).not.toContain('misc-pppopt')
    expect(parseStarRtkOgConfig('pos1-tidecorr: off\nmisc-bds-l1: b1c\n')).toEqual({
      'pos1-tidecorr': 'off',
      'misc-bds-l1': 'b1c',
    })
  })

  it('rejects invalid files, duplicate options, mismatched groups and unsupported SPP values', () => {
    expect(() => parseStarRtkOgConfig('pos1-posmode=kinematic\n')).toThrow('.yaml')
    expect(() => parseStarRtkOgConfig('pos1-posmode: kinematic\npos1-posmode: static\n')).toThrow(
      'YAML',
    )
    expect(() =>
      parseStarRtkOgConfig('pos1-posmode: kinematic\npositioning: { pos1-posmode: static }'),
    ).toThrow('重复')
    expect(() => parseStarRtkOgConfig('observations: { pos1-posmode: static }')).toThrow('分组')
    expect(() => parseStarRtkOgConfig('spp: { pos3-snrmask_L1: "14,15" }')).toThrow(
      'pos3-snrmask_L1',
    )
    expect(() => parseStarRtkOgConfig('spp: { pos3-clock-bias-noise: 0 }')).toThrow(
      'pos3-clock-bias-noise',
    )
    expect(parseStarRtkOgConfig('rtk: { pos2-snrmask_L1: "35,35,35,35,35,35,35,35,35" }')).toEqual({
      'pos2-snrmask_L1': '35,35,35,35,35,35,35,35,35',
    })
  })

  it('updates runtime settings and rebases paths only in the selected scope', () => {
    const source = `
files: {file-satantfile: 'igs #1.atx'}
postprocess:
  inputs: {rover: rover.obs, navigation: rover.nav}
realtime:
  streams: {inpstr1-type: tcpcli, inpstr1-path: '127.0.0.1:8020', inpstr2-type: file, inpstr2-path: base.rtcm3}
  server: {reference-week: 2311, reference-sow: 207411}
`
    const merged = mergeStarRtkOgRuntimeOptions(source, { solution: 'solution.pos' }, 'postprocess')
    const rebased = rebaseStarRtkOgConfig(merged, 'postprocess', (value) => `/input/${value}`)
    expect(parseStarRtkOgConfig(rebased)['file-satantfile']).toBe('/input/igs #1.atx')
    expect(readStarRtkOgRuntimeOptions(rebased, 'postprocess')).toEqual({
      rover: '/input/rover.obs',
      navigation: '/input/rover.nav',
      solution: '/input/solution.pos',
    })
    expect(readStarRtkOgRuntimeOptions(rebased, 'realtime')).toMatchObject({
      'inpstr1-path': '127.0.0.1:8020',
      'inpstr2-path': 'base.rtcm3',
      'reference-week': '2311',
    })
    const live = mergeStarRtkOgRuntimeOptions(
      source,
      { 'reference-week': '', 'reference-sow': '', 'max-base-age': '0.25' },
      'realtime',
    )
    expect(
      readStarRtkOgRuntimeOptions(
        rebaseStarRtkOgConfig(live, 'realtime', (value) => `/input/${value}`),
        'realtime',
      ),
    ).toEqual({
      'inpstr1-type': 'tcpcli',
      'inpstr1-path': '127.0.0.1:8020',
      'inpstr2-type': 'file',
      'inpstr2-path': '/input/base.rtcm3',
      'max-base-age': '0.25',
    })
  })

  it('passes rover observations first and requires a base only for RTK', () => {
    const request = {
      ...createDefaultRtkPostSettings(),
      engine: 'starrtk' as const,
      executablePath: '/opt/StarRTK-OG.exe',
      configPath: '/tmp/starrtk.yaml',
      roverObsPath: '/data/rover.obs',
      baseObsPath: '/data/base.obs',
      navPaths: ['/data/rover.nav'],
      outputPath: '/data/rover.pos',
      starRtkParameters: parseStarRtkOgConfig('pos1-posmode: kinematic\npos2-gloarmode: off\n'),
    }
    expect(rtkPostRequiresBase(request)).toBe(true)
    expect(buildRtkPostArgs(request)).toEqual([
      'post',
      '-k',
      request.configPath,
      '-o',
      request.outputPath,
      request.roverObsPath,
      request.baseObsPath,
      request.navPaths[0],
    ])
    const single = {
      ...request,
      baseObsPath: '',
      starRtkParameters: parseStarRtkOgConfig('pos1-posmode: 0\n'),
    }
    expect(starRtkIsSinglePoint(single.starRtkParameters)).toBe(true)
    expect(rtkPostRequiresBase(single)).toBe(false)
    expect(buildRtkPostArgs(single)).toEqual([
      'post',
      '-k',
      request.configPath,
      '-o',
      request.outputPath,
      request.roverObsPath,
      request.navPaths[0],
    ])
    expect(() => buildRtkPostArgs({ ...request, baseObsPath: '' })).toThrow('基站 RINEX OBS')
  })

  it('drops obsolete configurations and recognizes OG executable names', () => {
    expect(() => parseStarRtkOgConfig('processing: { positioning_mode: rtk }')).toThrow('YAML')
    expect(restoreStarRtkOgConfigContent('processing: {}')).toBe('')
    expect(restoreStarRtkOgConfigContent('pos1-posopt5=on\n')).toBe('')
    expect(restoreStarRtkOgConfigContent('pos1-posopt5: on\n')).toBe('pos1-posopt5: on\n')
    expect(isStarRtkOgExecutable('C:/bin/StarRTK-OG.exe')).toBe(true)
    expect(isStarRtkOgExecutable('C:/bin/StarRTK.exe')).toBe(false)
  })

  it('builds OG realtime arguments and rejects legacy replay modifiers explicitly', () => {
    const request = {
      ...createDefaultRtkNaviSettings(),
      engine: 'starrtk' as const,
      starRtkMaxBaseAgeS: 0.75,
      inputs: [
        {
          enabled: true,
          type: 'file' as const,
          format: 'rtcm3' as const,
          path: '/data/rover.rtcm3',
          timeTag: false,
          replaySpeed: 1,
        },
        {
          enabled: true,
          type: 'tcpcli' as const,
          format: 'rtcm3' as const,
          path: '127.0.0.1:8882',
          timeTag: false,
          replaySpeed: 1,
        },
      ],
    }
    expect(buildStarRtkRtcmArgs(request, '/tmp/starrtk.yaml', '/data/live.pos')).toEqual([
      'rtcm',
      '--rover',
      '/data/rover.rtcm3',
      '--base',
      'tcp://127.0.0.1:8882',
      '-k',
      '/tmp/starrtk.yaml',
      '-o',
      '/data/live.pos',
      '--max-base-age',
      '0.75',
    ])
    expect(
      buildStarRtkRtcmArgs(
        { ...request, starRtkReference: { week: 2311, secondsOfWeek: 207411 } },
        '/tmp/starrtk.yaml',
        '/data/live.pos',
      ).slice(-3),
    ).toEqual(['--reference', '2311', '207411'])
    expect(() =>
      buildStarRtkRtcmArgs(
        { ...request, starRtkReference: { week: 2311 } },
        '/tmp/starrtk.yaml',
        '/data/live.pos',
      ),
    ).toThrow('周内秒')
    expect(() =>
      buildStarRtkRtcmArgs(
        { ...request, inputs: [{ ...request.inputs[0], timeTag: true }, request.inputs[1]] },
        '/tmp/starrtk.yaml',
        '/data/live.pos',
      ),
    ).toThrow('不支持 ::T 或倍速')
    expect(() =>
      buildStarRtkRtcmArgs(
        { ...request, inputs: [{ ...request.inputs[0], replaySpeed: 2 }, request.inputs[1]] },
        '/tmp/starrtk.yaml',
        '/data/live.pos',
      ),
    ).toThrow('不支持 ::T 或倍速')
  })
})
