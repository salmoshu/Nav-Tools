import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultRtkPostSettings } from '@/core/gnsslib/RtkPost'
import { createDefaultRtkNaviSettings } from '@/core/gnsslib/RtkNavi'

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
})

describe('GNSS Solver default parameter presets', () => {
  it('resets OpenGNSS post options and detaches a loaded config without changing input files', async () => {
    const { useRtkPost } = await import('@/composables/useRtkPost')
    const post = useRtkPost()
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: { rtkPostReadConfig: async () => 'pos1-elmask=35\n' },
    })
    post.settings.roverObsPath = '/data/rover.obs'
    post.settings.outputPath = '/data/custom-output.pos'
    post.draftConfigPath.value = '/data/custom.conf'
    expect(await post.loadConfig()).toBe(true)
    post.confirmOptions()
    post.updateOption('elevationMaskDeg', 50)
    post.resetOptions()

    expect(post.settings.configPath).toBe('')
    expect(post.draftConfigPath.value).toBe('')
    expect(post.hasPendingOptions.value).toBe(false)
    expect(post.draftOptions).toEqual(createDefaultRtkPostSettings().options)
    expect(post.settings.roverObsPath).toBe('/data/rover.obs')
    expect(post.settings.outputPath).toBe('/data/custom-output.pos')
  })

  it('restores the RTKLIB-EX native schema defaults and leaves the chosen executable alone', async () => {
    const { useRtkPost } = await import('@/composables/useRtkPost')
    const post = useRtkPost()
    post.settings.engine = 'rtklib-ex'
    post.settings.rtklibEx = {
      executablePath: '/tools/rnx2rtkp.exe',
      configPath: '/data/custom-ex.conf',
      parameters: { 'pos1-posmode': 'single', 'out-solformat': 'nmea' },
    }
    post.resetOptions()

    expect(post.settings.rtklibEx).toEqual({
      executablePath: '/tools/rnx2rtkp.exe',
      configPath: '',
      parameters: {},
    })
    expect(post.activeOptions.value).toMatchObject({ mode: 2, outputFormat: 'llh' })
  })

  it('restores default realtime processing, timing and format without replacing streams', async () => {
    const { useRtkNavi } = await import('@/composables/useRtkNavi')
    const navi = useRtkNavi()
    navi.settings.inputs[0].path = 'COM17:115200'
    navi.settings.options.baseConfigPath = '/data/custom.conf'
    navi.settings.options.elevationMaskDeg = 35
    navi.resetOptions()
    expect(navi.settings.options).toEqual(createDefaultRtkNaviSettings().options)
    expect(navi.settings.inputs[0].path).toBe('COM17:115200')

    navi.settings.engine = 'starrtk'
    navi.settings.starRtk.inputs[0].path = '/data/rover.rtcm3'
    navi.settings.starRtk.nativeParameters = { 'pos1-posopt5': 'on' }
    navi.settings.starRtk.nativeConfigPath = '/data/og.conf'
    navi.settings.starRtk.maxBaseAgeS = 2
    navi.settings.starRtk.referenceWeek = 2311
    navi.settings.starRtk.referenceSeconds = 207411
    navi.settings.starRtk.solutionFormat = 'nmea'
    navi.resetOptions()
    expect(navi.settings.starRtk.nativeParameters).toEqual({})
    expect(navi.settings.starRtk.nativeConfigPath).toBe('')
    expect(navi.settings.starRtk.maxBaseAgeS).toBe(1)
    expect(navi.settings.starRtk.referenceWeek).toBeUndefined()
    expect(navi.settings.starRtk.referenceSeconds).toBeUndefined()
    expect(navi.settings.starRtk.solutionFormat).toBe('pos')
    expect(navi.settings.starRtk.inputs[0].path).toBe('/data/rover.rtcm3')
  })
})
