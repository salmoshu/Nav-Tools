import { describe, expect, it } from 'vitest'
import { STAR_RTK_OG_OPTIONS, validateStarRtkOgParameters } from '@/core/gnsslib/StarRtkOgConfig'
import en from '@/i18n/locales/en-US/gnssLib'
import zh from '@/i18n/locales/zh-CN/gnssLib'

describe('StarRTK-OG 2.0.9 options', () => {
  it('uses the shared default.yaml preset for new profiles', () => {
    const preset = Object.fromEntries(STAR_RTK_OG_OPTIONS.map((o) => [o.key, o.defaultValue]))
    expect(validateStarRtkOgParameters(preset)).toMatchObject({
      'pos1-navsys': '45',
      'pos2-par-rank': 'variance',
      'pos3-spp-mode': 'ekf',
      'pos3-spp-frequency': 'single',
      'pos3-accel-noise': '1',
      'pos3-clock-bias-noise': '25',
      'pos3-code-innovation-sigma': '3.5',
      'pos3-doppler-innovation-sigma': '5',
      'pos3-code-huber-sigma': '1.75',
      'pos3-doppler-huber-sigma': '3',
      'pos3-rwls-code-huber-sigma': '2',
      'pos3-rwls-doppler-huber-sigma': '5',
      'pos3-doppler-sign': 'auto',
      'pos3-doppler-cn0-weighting': 'off',
      'pos3-clock-drift-aids-bias': 'on',
      'pos3-wls-reseed-on-reject': 'on',
      'out-solformat': 'nmea',
      'out-tdx-diagnostics': 'off',
    })
  })

  it('keeps native enum numbering and accepts only names for the EKF frequency mode', () => {
    expect(
      validateStarRtkOgParameters({
        'pos1-frequency': '3',
        'pos2-par-rank': '2',
        'pos3-spp-mode': '2',
        'pos3-spp-frequency': 'multi',
        'pos3-doppler-sign': '1',
        'out-tdx-diagnostics': '1',
      }),
    ).toEqual({
      'pos1-frequency': 'l1+l5',
      'pos2-par-rank': 'variance-snr',
      'pos3-spp-mode': 'rwls',
      'pos3-spp-frequency': 'multi',
      'pos3-doppler-sign': 'reversed',
      'out-tdx-diagnostics': 'on',
    })
    expect(validateStarRtkOgParameters({ 'pos1-frequency': '4' })['pos1-frequency']).toBe(
      'l1+l2+l5',
    )
    expect(() => validateStarRtkOgParameters({ 'pos3-spp-frequency': '1' })).toThrow(
      'pos3-spp-frequency',
    )
  })

  it('allows zero only for the per-observation innovation and Huber thresholds', () => {
    const thresholds = [
      'pos3-code-innovation-sigma',
      'pos3-doppler-innovation-sigma',
      'pos3-code-huber-sigma',
      'pos3-doppler-huber-sigma',
      'pos3-rwls-code-huber-sigma',
      'pos3-rwls-doppler-huber-sigma',
    ]
    for (const key of thresholds) {
      expect(validateStarRtkOgParameters({ [key]: '0' })).toEqual({ [key]: '0' })
      expect(() => validateStarRtkOgParameters({ [key]: '-0.5' })).toThrow(key)
    }
    for (const key of ['pos3-innovation-sigma', 'pos3-min-code-sigma', 'pos3-max-gap']) {
      expect(() => validateStarRtkOgParameters({ [key]: '0' })).toThrow(key)
    }
  })

  it('uses native option groups and provides labels in both languages', () => {
    const groups = Object.fromEntries(STAR_RTK_OG_OPTIONS.map((o) => [o.key, o.group]))
    expect(groups).toMatchObject({
      'pos2-par-rank': 'ambiguity',
      'pos3-spp-frequency': 'spp',
      'pos3-doppler-cn0-weighting': 'spp',
      'out-tdx-diagnostics': 'output',
    })
    for (const locale of [en, zh]) {
      const labels = { ...locale.rtklibEx.optionLabels, ...locale.starRtk.optionLabels }
      for (const { key, group } of STAR_RTK_OG_OPTIONS) {
        expect(locale.starRtk.groups).toHaveProperty(group)
        expect(labels).toHaveProperty(key === 'pos2-rejionno' ? 'pos2-rejphase' : key)
      }
    }
  })
})
