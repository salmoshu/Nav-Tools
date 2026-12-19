import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import {
  inspectStarRtkOgConfig,
  isStarRtkOgExecutable,
  mergeStarRtkOgConfig,
  mergeStarRtkOgRuntimeOptions,
  parseStarRtkOgConfig,
  readStarRtkOgRuntimeOptions,
  rebaseStarRtkOgConfig,
  restoreStarRtkOgConfigContent,
  starRtkIsSinglePoint,
  starRtkFileFormat,
  validateStarRtkMovingBase,
  validateStarRtkOgParameters,
} from '@/core/gnsslib/StarRtkOgConfig'
import {
  buildRtkPostArgs,
  buildStarRtkPostConfig,
  createDefaultRtkPostSettings,
  defaultRtkPostOutputPath,
  rtkPostRequiresBase,
} from '@/core/gnsslib/RtkPost'
import {
  buildStarRtkRealtimeConfig,
  buildStarRtkRtcmArgs,
  buildRtkNaviConfig,
  starRtkRealtimeOutputs,
  createDefaultRtkNaviSettings,
} from '@/core/gnsslib/RtkNavi'

describe('StarRTK-OG YAML configuration', () => {
  it('distinguishes profile aliases, the 36-column separator and 27-column CSV', () => {
    const formats = validateStarRtkOgParameters({ 'out-solformat': '4', 'pos1-posmode': '5' })
    expect(formats).toEqual({ 'out-solformat': 'moving-base-csv', 'pos1-posmode': 'movingbase' })
    expect(validateStarRtkOgParameters({ 'out-solformat': '5' })['out-solformat']).toBe(
      'moving-base',
    )
    expect(starRtkFileFormat('moving-base', ',')).toBe('mb.csv')
    expect(starRtkFileFormat('moving-base-csv')).toBe('csv')
    expect(defaultRtkPostOutputPath('run.obs', 'moving-base', 'starrtk')).toBe('run.starrtk.mb.pos')
    expect(defaultRtkPostOutputPath('run.obs', 'moving-base', 'starrtk', ',')).toBe(
      'run.starrtk.mb.csv',
    )
    expect(defaultRtkPostOutputPath('run.obs', 'moving-base-csv', 'starrtk')).toBe(
      'run.starrtk.csv',
    )
    const profile = parseStarRtkOgConfig(mergeStarRtkOgConfig('', formats))
    expect(profile).toMatchObject({
      'pos2-basesig': '0.005',
      'pos2-mb-max-time': '0.001',
      'pos2-mb-max-heading-std': '2',
      'pos2-mb-max-pitch-std': '3',
      'out-nmeahdt': 'on',
      'out-nmeaths': 'off',
    })
    expect(Object.keys(profile).filter((key) => key.startsWith('pos2-mb-'))).toHaveLength(10)
    expect(mergeStarRtkOgConfig('', {})).not.toContain('pos2-mb-')
  })

  it('checks consistency between mode, profile, stream format and RTCM extension', () => {
    const params = {
      'pos1-posmode': 'movingbase',
      'out-solformat': 'moving-base',
      'out-fieldsep': ',',
    }
    expect(
      starRtkRealtimeOutputs(
        { 'outstr1-path': 'pair.csv', 'outstr1-type': 'file', 'outstr1-format': 'pos' },
        '',
        params,
      )[0].format,
    ).toBe('mb.csv')
    const request = {
      ...createDefaultRtkNaviSettings(),
      engine: 'starrtk' as const,
      executablePath: 'og',
      starRtkConfigContent:
        'positioning: {pos1-posmode: movingbase}\noutput: {out-solformat: moving-base}\n',
      inputs: ['a', 'b'].map((path) => ({
        enabled: true,
        type: 'file' as const,
        format: 'rtcm3' as const,
        path,
        timeTag: false,
        replaySpeed: 1,
      })),
    }
    const llh = buildRtkNaviConfig({ ...request, starRtkSolutionFormat: 'pos' }, 'test.pos')
    expect(parseStarRtkOgConfig(llh, 'realtime')['out-solformat']).toBe('llh')
    expect(parseStarRtkOgConfig(llh, 'postprocess')['out-solformat']).toBe('moving-base')
    expect(() =>
      buildRtkNaviConfig({ ...request, starRtkSolutionFormat: 'csv' }, 'test.mb.csv'),
    ).toThrow('扩展名')
    expect(() => validateStarRtkMovingBase({ 'pos1-posmode': 'kinematic' }, true)).toThrow(
      'movingbase',
    )
    for (const [key, value] of [
      ['pos2-mb-max-time', '1.02'],
      ['pos2-mb-max-length-error', '-1'],
      ['pos2-basesig', '0'],
    ]) {
      expect(() => validateStarRtkMovingBase({ ...params, [key]: value }, true)).toThrow(key)
    }
  })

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

  it('rejects invalid files, duplicate options, mismatched groups and invalid form edits', () => {
    expect(() => parseStarRtkOgConfig('pos1-posmode=kinematic\n')).toThrow('.yaml')
    expect(() => parseStarRtkOgConfig('pos1-posmode: kinematic\npos1-posmode: static\n')).toThrow(
      'YAML',
    )
    expect(() =>
      parseStarRtkOgConfig('pos1-posmode: kinematic\npositioning: { pos1-posmode: static }'),
    ).toThrow('重复')
    expect(() => parseStarRtkOgConfig('observations: { pos1-posmode: static }')).toThrow('分组')
    expect(() => validateStarRtkOgParameters({ 'pos3-snrmask_L1': '14,15' })).toThrow(
      'pos3-snrmask_L1',
    )
    expect(() => validateStarRtkOgParameters({ 'pos3-clock-bias-noise': '0' })).toThrow(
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

  it('leaves entirely unknown profiles untouched and still recognizes OG executable names', () => {
    const source = 'processing: { positioning_mode: rtk }'
    expect(parseStarRtkOgConfig(source)).toEqual({})
    expect(restoreStarRtkOgConfigContent(source)).toBe(source)
    expect(mergeStarRtkOgConfig(source, {})).toBe(source)
    expect(restoreStarRtkOgConfigContent('pos1-posopt5=on\n')).toBe('')
    expect(restoreStarRtkOgConfigContent('pos1-posopt5: on\n')).toBe('pos1-posopt5: on\n')
    expect(isStarRtkOgExecutable('C:/bin/StarRTK-OG.exe')).toBe(true)
    expect(isStarRtkOgExecutable('C:/bin/StarRTK.exe')).toBe(false)
  })

  it('preserves future groups, structured values and unknown overrides during edits and reloads', () => {
    const source = [
      '# future profile',
      'spp: {pos3-spp-mode: ekf, pos3-snrmask_L1: 15}',
      'extension.v3: &extra { id: 12345678901234567890, files: [one, two] }',
      'postprocess:',
      '  spp:',
      '    pos3-spp-mode: new-estimator # keep this override',
      '    pos3-snrmask_L1: [15, 16]',
      '    pos3-weights: *extra',
      '    pos3-max-gap: 30',
      '  inputs: { rover: rover.obs, data: {file: custom.dat} }',
      'realtime: { streams: [future], spp: {pos3-spp-mode: rwls} }',
      '',
    ].join('\r\n')
    const { parameters, passthrough, runtime } = inspectStarRtkOgConfig(source, 'postprocess')
    expect(parameters).toEqual({ 'pos3-max-gap': '30' })
    expect(runtime).toEqual({ rover: 'rover.obs' })
    expect(passthrough).toEqual(
      new Set(['extension.v3', 'pos3-spp-mode', 'pos3-snrmask_L1', 'pos3-weights', 'data']),
    )
    expect(mergeStarRtkOgConfig(source, parameters)).toBe(source)
    expect(mergeStarRtkOgRuntimeOptions(source, runtime, 'postprocess')).toBe(source)
    expect(restoreStarRtkOgConfigContent(source)).toBe(source)
    const updated = mergeStarRtkOgConfig(source, { 'pos3-max-gap': '20' })
    expect(updated).toContain('12345678901234567890')
    expect(updated).toContain('# keep this override')
    expect(parse(updated).postprocess.spp).toEqual({
      ...parse(source).postprocess.spp,
      'pos3-max-gap': 20,
    })
    expect(parseStarRtkOgConfig(updated, 'realtime')['pos3-spp-mode']).toBe('rwls')
    expect(parse(updated).realtime).toEqual(parse(source).realtime)
  })

  it('passes a newer codec and native transports through without injecting workspace defaults', () => {
    const source = [
      'output: { out-solformat: v3-binary }',
      'realtime:',
      '  positioning: { pos1-posmode: single }',
      '  streams: { inpstr1-type: future, inpstr1-path: { source: new } }',
      '',
    ].join('\n')
    expect(
      buildStarRtkPostConfig({
        ...createDefaultRtkPostSettings(),
        starRtkConfigContent: source,
      }),
    ).toBe(source)
    const live = { ...createDefaultRtkNaviSettings(), inputs: [], starRtkConfigContent: source }
    expect(buildStarRtkRealtimeConfig(live)).toBe(source)
    expect(buildStarRtkRtcmArgs(live, 'future.yaml', 'preview.pos')).toEqual([
      'rtcm',
      '-k',
      'future.yaml',
      '-o',
      'preview.pos',
    ])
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
