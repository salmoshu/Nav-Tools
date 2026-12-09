import { isMap, isScalar, parseDocument, type Document, type Scalar, type YAMLMap } from 'yaml'
import type { RtkLibExOption, RtkLibExParameters } from './RtkLibExConfig'

export interface StarRtkOgConfigFields {
  starRtkParameters?: RtkLibExParameters
  starRtkConfigContent?: string
  starRtkConfigPath?: string
}

export type StarRtkSolutionFormat = 'pos' | 'nmea'
export type StarRtkOgScope = 'postprocess' | 'realtime'

// Shared defaults follow StarRTK-OG's config/og/default.yaml. The workspace
// defaults to LLH output and does not generate retired or EX-only options.
const rows: readonly [string, RtkLibExOption['format'], string, string][] = [
  [
    'pos1-posmode',
    3,
    'kinematic',
    '0:single,2:kinematic,3:static,4:static-start,5:movingbase,6:fixed',
  ],
  ['pos1-frequency', 3, 'l1+l2+l5', '1:l1,2:l1+l2,3:l1+l2+l5,4:l1+l5'],
  ['pos1-soltype', 3, 'forward', '0:forward,1:backward,2:combined,3:combined-nophasereset'],
  ['pos1-elmask', 1, '25', 'deg'],
  ['pos1-dynamics', 3, 'on', '0:off,1:on'],
  ['pos1-tidecorr', 3, 'off', '0:off,1:on,2:otl'],
  ['pos1-ionoopt', 3, 'brdc', '0:off,1:brdc,3:dual-freq,4:est-stec,5:ionex-tec,6:qzs-brdc'],
  ['pos1-tropopt', 3, 'saas', '0:off,1:saas,2:sbas,3:est-ztd,4:est-ztdgrad'],
  ['pos1-sateph', 3, 'brdc', '0:brdc'],
  ['pos1-posopt2', 3, 'off', '0:off,1:on'],
  ['pos1-posopt5', 3, 'off', '0:off,1:on'],
  ['pos1-exclsats', 2, '', 'prn ...'],
  ['pos1-navsys', 0, '41', '1:gps+2:sbas+4:glo+8:gal+16:qzs+32:bds+64:navic'],
  ['pos1-tint', 1, '1', 's'],
  ['pos2-armode', 3, 'fix-and-hold', '0:off,1:continuous,2:instantaneous,3:fix-and-hold'],
  ['pos2-gloarmode', 3, 'off', '0:off,1:on,2:autocal,3:fix-and-hold'],
  ['pos2-arthres', 1, '3', ''],
  ['pos2-arthresmin', 1, '1.3', ''],
  ['pos2-arthresmax', 1, '3', ''],
  ['pos2-arthres1', 1, '1.0', ''],
  ['pos2-arthres2', 1, '0', ''],
  ['pos2-arthres3', 1, '1e-09', ''],
  ['pos2-arthres4', 1, '1e-05', ''],
  ['pos2-varholdamb', 1, '0.1', 'cyc^2'],
  ['pos2-gainholdamb', 1, '0.01', ''],
  ['pos2-arlockcnt', 0, '0', ''],
  ['pos2-minfixsats', 0, '4', ''],
  ['pos2-minholdsats', 0, '5', ''],
  ['pos2-mindropsats', 0, '10', ''],
  ['pos2-arelmask', 1, '25', 'deg'],
  ['pos2-arminfix', 0, '4', ''],
  ['pos2-elmaskhold', 1, '25', 'deg'],
  ['pos2-aroutcnt', 0, '20', ''],
  ['pos2-snrmask_r', 3, 'on', '0:off,1:on'],
  ['pos2-snrmask_b', 3, 'on', '0:off,1:on'],
  ['pos2-snrmask_L1', 2, '35', 'dB-Hz'],
  ['pos2-snrmask_L2', 2, '35', 'dB-Hz'],
  ['pos2-snrmask_L5', 2, '35', 'dB-Hz'],
  ['pos2-maxage', 1, '30', 's'],
  ['pos2-slipthres', 1, '0.05', 'm'],
  ['pos2-dopthres', 1, '10.0', 'm'],
  ['pos2-rejionno', 1, '1', 'm'],
  ['pos2-rejcode', 1, '100', 'm'],
  ['pos2-niter', 0, '2', ''],
  ['pos2-baselen', 1, '0', 'm'],
  ['pos2-basesig', 1, '0', 'm'],
  ['pos3-spp-mode', 3, 'ekf', '0:wls,1:ekf'],
  ['pos3-snrmask_r', 3, 'on', '0:off,1:on'],
  ['pos3-snrmask_L1', 2, '15', 'dB-Hz'],
  ['pos3-snrmask_L2', 2, '15', 'dB-Hz'],
  ['pos3-snrmask_L5', 2, '15', 'dB-Hz'],
  ['pos3-accel-noise', 1, '2.0', 'm/s²'],
  ['pos3-clock-bias-noise', 1, '5.0', 'm'],
  ['pos3-clock-drift-noise', 1, '1.0', 'm/s'],
  ['pos3-min-code-sigma', 1, '1.5', 'm'],
  ['pos3-min-doppler-sigma', 1, '0.2', 'm/s'],
  ['pos3-innovation-sigma', 1, '5.0', 'σ'],
  ['pos3-max-gap', 1, '10.0', 's'],
  ['out-solformat', 3, 'llh', '0:llh,1:xyz,2:enu,3:nmea'],
  ['out-outhead', 3, 'on', '0:off,1:on'],
  ['out-outopt', 3, 'on', '0:off,1:on'],
  ['out-outvel', 3, 'off', '0:off,1:on'],
  ['out-timesys', 3, 'gpst', '0:gpst,1:utc,2:jst'],
  ['out-timeform', 3, 'hms', '0:tow,1:hms'],
  ['out-timendec', 0, '3', ''],
  ['out-degform', 3, 'deg', '0:deg,1:dms'],
  ['out-fieldsep', 2, '', ''],
  ['out-outsingle', 3, 'on', '0:off,1:on'],
  ['out-height', 3, 'ellipsoidal', '0:ellipsoidal,1:geodetic'],
  ['out-geoid', 3, 'internal', '0:internal,1:egm96,2:egm08_2.5,3:egm08_1,4:gsi2000'],
  ['out-solstatic', 3, 'all', '0:all,1:single'],
  ['out-nmeaintv1', 1, '0', 's'],
  ['out-nmeagst', 3, 'off', '0:off,1:on'],
  ['out-outstat', 3, 'off', '0:off,1:state,2:residual'],
  ['out-trace', 0, '0', '0–5'],
  ['stats-eratio1', 1, '300', ''],
  ['stats-eratio2', 1, '300', ''],
  ['stats-eratio5', 1, '300', ''],
  ['stats-errphase', 1, '0.003', 'm'],
  ['stats-errphaseel', 1, '0', 'm'],
  ['stats-errphasebl', 1, '0', 'm/10km'],
  ['stats-errdoppler', 1, '1', 'Hz'],
  ['stats-snrmax', 1, '52', 'dB.Hz'],
  ['stats-errsnr', 1, '0.003', 'm'],
  ['stats-errrcv', 1, '0', ' '],
  ['stats-stdbias', 1, '30', 'm'],
  ['stats-stdiono', 1, '0.03', 'm'],
  ['stats-stdtrop', 1, '0.3', 'm'],
  ['stats-prnaccelh', 1, '3', 'm/s^2'],
  ['stats-prnaccelv', 1, '1', 'm/s^2'],
  ['stats-prnbias', 1, '0.0001', 'm'],
  ['stats-prniono', 1, '0.001', 'm'],
  ['stats-prntrop', 1, '0.0001', 'm'],
  ['stats-clkstab', 1, '5e-12', 's/s'],
  ['ant1-postype', 3, 'llh', '0:llh,1:xyz,2:single,3:posfile,4:rinexhead,5:rtcm,6:raw'],
  ['ant1-pos1', 1, '0', 'deg|m'],
  ['ant1-pos2', 1, '0', 'deg|m'],
  ['ant1-pos3', 1, '0', 'm|m'],
  ['ant1-anttype', 2, '', ''],
  ['ant1-antdele', 1, '0', 'm'],
  ['ant1-antdeln', 1, '0', 'm'],
  ['ant1-antdelu', 1, '0', 'm'],
  ['ant2-postype', 3, 'rinexhead', '0:llh,1:xyz,2:single,3:posfile,4:rinexhead,5:rtcm,6:raw'],
  ['ant2-pos1', 1, '0', 'deg|m'],
  ['ant2-pos2', 1, '0', 'deg|m'],
  ['ant2-pos3', 1, '0', 'm|m'],
  ['ant2-anttype', 2, '', ''],
  ['ant2-antdele', 1, '0', 'm'],
  ['ant2-antdeln', 1, '0', 'm'],
  ['ant2-antdelu', 1, '0', 'm'],
  ['misc-bds-l1', 3, 'b1i', '0:b1i,1:b1c'],
  ['misc-timeinterp', 3, 'off', '0:off,1:on'],
  ['misc-rnxopt1', 2, '', ''],
  ['misc-rnxopt2', 2, '', ''],
  ['misc-rtk-sat-slots', 0, '0', ''],
  ['misc-rtk-amb-slots', 0, '0', ''],
  ['misc-rtk-iono-slots', 0, '0', ''],
  ['file-satantfile', 2, '', ''],
  ['file-rcvantfile', 2, '', ''],
  ['file-staposfile', 2, '', ''],
  ['file-geoidfile', 2, '', ''],
  ['file-ionofile', 2, '', ''],
  ['file-dcbfile', 2, '', ''],
  ['file-eopfile', 2, '', ''],
  ['file-blqfile', 2, '', ''],
  ['file-tracefile', 2, '', ''],
]

function optionGroup(key: string): string {
  if (['pos1-posmode', 'pos1-soltype', 'pos1-dynamics', 'pos1-tint'].includes(key))
    return 'positioning'
  if (
    [
      'pos1-frequency',
      'pos1-elmask',
      'pos1-exclsats',
      'pos1-navsys',
      'misc-bds-l1',
      'misc-rnxopt1',
      'misc-rnxopt2',
    ].includes(key)
  ) {
    return 'observations'
  }
  if (key.startsWith('pos1-')) return 'models'
  if (
    key.startsWith('pos2-ar') ||
    [
      'pos2-gloarmode',
      'pos2-varholdamb',
      'pos2-gainholdamb',
      'pos2-elmaskhold',
      'pos2-minfixsats',
      'pos2-minholdsats',
      'pos2-mindropsats',
    ].includes(key)
  )
    return 'ambiguity'
  if (key.startsWith('pos2-') || key.startsWith('misc-')) return 'rtk'
  if (key.startsWith('pos3-')) return 'spp'
  if (key.startsWith('stats-')) return 'noise'
  if (key.startsWith('out-')) return 'output'
  if (key.startsWith('ant')) return 'stations'
  return 'files'
}

export const STAR_RTK_OG_OPTIONS: readonly RtkLibExOption[] = rows.map(
  ([key, format, defaultValue, detail]) => ({
    key,
    legacyKey: key === 'pos2-dopthres' ? 'pos2-thresdop' : undefined,
    group: optionGroup(key),
    format,
    defaultValue,
    detail,
    choices:
      format === 3
        ? detail.split(',').map((entry) => {
            const [code, label] = entry.split(':', 2)
            return { code, label }
          })
        : [],
  }),
)

const optionsByKey = new Map(STAR_RTK_OG_OPTIONS.map((option) => [option.key, option]))
optionsByKey.set('pos2-thresdop', optionsByKey.get('pos2-dopthres')!)

const commonGroups = new Set(STAR_RTK_OG_OPTIONS.map(({ group }) => group))
const runtimeGroups = { postprocess: ['inputs'], realtime: ['streams', 'server'] } as const
const scopes = ['postprocess', 'realtime'] as const
const postprocessOptions = new Set([
  'rover',
  'base',
  'navigation',
  'solution',
  'start',
  'end',
  'interval-s',
])
const serverOptions = new Set([
  'misc-svrcycle',
  'misc-timeout',
  'misc-reconnect',
  'misc-nmeacycle',
  'misc-buffsize',
  'misc-navmsgsel',
  'misc-proxyaddr',
  'misc-fswapmargin',
  'max-base-age',
  'reference-week',
  'reference-sow',
])
const numberRuntimeOptions = new Set([
  'interval-s',
  'max-base-age',
  'reference-sow',
  'inpstr2-nmealat',
  'inpstr2-nmealon',
])
const integerRuntimeOptions = new Set([
  'misc-svrcycle',
  'misc-timeout',
  'misc-reconnect',
  'misc-nmeacycle',
  'misc-buffsize',
  'misc-fswapmargin',
  'reference-week',
])
const numericValue = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/
const snrKey = /^pos[23]-snrmask_L[125]$/
const textLimits = new Map([
  ['ant1-anttype', 63],
  ['ant2-anttype', 63],
  ['out-fieldsep', 63],
  ['misc-rnxopt1', 255],
  ['misc-rnxopt2', 255],
])

function normalizeOption(option: RtkLibExOption, input: string): string {
  if (/[\r\n\0]/.test(input)) throw new Error(`无效的 StarRTK-OG 参数：${option.key}`)
  const value = input.trim()
  if (option.format === 3) {
    const choice = option.choices.find(({ code, label }) => code === value || label === value)
    if (choice) return choice.label
  } else if (snrKey.test(option.key)) {
    const bins = value.split(',').map((bin) => bin.trim())
    if (
      (bins.length === 1 || bins.length === 9) &&
      bins.every(
        (bin) => numericValue.test(bin) && Number.isFinite(Number(bin)) && Number(bin) >= 0,
      )
    ) {
      return bins.map((bin) => String(Number(bin))).join(',')
    }
  } else if (option.format === 2) {
    if (new TextEncoder().encode(input).length <= (textLimits.get(option.key) ?? 1023)) return input
  } else {
    const number = Number(value)
    if (
      option.format === 1 &&
      numericValue.test(value) &&
      Number.isFinite(number) &&
      (!option.key.startsWith('pos3-') || number > 0)
    )
      return String(number)
    if (
      option.format === 0 &&
      /^[+-]?\d+$/.test(value) &&
      number >= -2147483648 &&
      number <= 2147483647
    ) {
      return String(number)
    }
  }
  throw new Error(`无效的 StarRTK-OG 参数：${option.key}`)
}

export function validateStarRtkOgParameters(params: RtkLibExParameters): RtkLibExParameters {
  const normalized: RtkLibExParameters = {}
  for (const [key, raw] of Object.entries(params)) {
    const option = optionsByKey.get(key)
    if (!option || typeof raw !== 'string') throw new Error(`未知的 StarRTK-OG 参数：${key}`)
    normalized[option.key] = normalizeOption(option, raw)
  }
  return normalized
}

interface OptionEntry {
  key: string
  value: Scalar
  group?: string
}

function runtimeGroup(scope: StarRtkOgScope, key: string): string | undefined {
  if (scope === 'postprocess') return postprocessOptions.has(key) ? 'inputs' : undefined
  if (serverOptions.has(key)) return 'server'
  if (
    /^(?:inpstr[1-3]|outstr[1-2])-(?:type|path|format)$|^logstr[1-3]-(?:type|path)$|^inpstr2-nmea(?:req|lat|lon)$/.test(
      key,
    )
  ) {
    return 'streams'
  }
  return undefined
}

function scalarText(node: unknown, key: string): string {
  if (isScalar(node)) {
    if (typeof node.value === 'string' && !node.value.includes('\0')) return node.value
    if (
      typeof node.value === 'boolean' ||
      (typeof node.value === 'number' && Number.isFinite(node.value))
    ) {
      return node.source ?? String(node.value)
    }
  }
  throw new Error(`StarRTK-OG YAML 参数必须是标量：${key}`)
}

function entriesIn(layer: YAMLMap, scope?: StarRtkOgScope): OptionEntry[] {
  const entries: OptionEntry[] = []
  const seen = new Set<string>()
  const modeGroups: readonly string[] = scope ? runtimeGroups[scope] : []
  const append = (nodeKey: unknown, nodeValue: unknown, group?: string) => {
    const key = scalarText(nodeKey, 'key')
    if (!/^[A-Za-z][\w-]*$/.test(key)) throw new Error(`无效的 StarRTK-OG YAML 参数名：${key}`)
    if (seen.has(key)) throw new Error(`重复的 StarRTK-OG YAML 参数：${key}`)
    const expectedGroup = optionsByKey.get(key)?.group ?? (scope && runtimeGroup(scope, key))
    if (group && expectedGroup && group !== expectedGroup)
      throw new Error(`StarRTK-OG YAML 参数分组错误：${key}`)
    if (!isScalar(nodeValue)) throw new Error(`StarRTK-OG YAML 参数必须是标量：${key}`)
    scalarText(nodeValue, key)
    seen.add(key)
    entries.push({ key, value: nodeValue, group })
  }

  for (const { key: nodeKey, value } of layer.items) {
    const key = scalarText(nodeKey, 'key')
    if (!scope && scopes.some((mode) => mode === key)) continue
    if (commonGroups.has(key) || modeGroups.includes(key)) {
      if (!isMap(value)) throw new Error(`StarRTK-OG YAML 分组必须是映射：${key}`)
      for (const field of value.items) append(field.key, field.value, key)
    } else if (isMap(value)) {
      throw new Error(`未知的 StarRTK-OG YAML 分组：${key}`)
    } else {
      append(nodeKey, value)
    }
  }
  return entries
}

function readProfile(source: string) {
  const document: Document = parseDocument(source.replace(/^\uFEFF/, ''))
  if (document.errors.length)
    throw new Error(`StarRTK-OG YAML 配置无效：${document.errors[0].message}`)
  if (document.contents === null) document.contents = document.createNode({})
  if (!isMap(document.contents)) throw new Error('StarRTK-OG 需要 .yaml 或 .yml 配置映射')
  const common = entriesIn(document.contents)
  const scoped = { postprocess: [] as OptionEntry[], realtime: [] as OptionEntry[] }
  for (const scope of scopes) {
    const layer = document.get(scope, true)
    if (layer === undefined) continue
    if (!isMap(layer)) throw new Error(`StarRTK-OG YAML 分组必须是映射：${scope}`)
    scoped[scope] = entriesIn(layer, scope)
  }
  return { document, common, scoped }
}

function solverParameters(entries: readonly OptionEntry[]): RtkLibExParameters {
  const params: RtkLibExParameters = {}
  for (const entry of entries) {
    const option = optionsByKey.get(entry.key)
    if (option) params[option.key] = normalizeOption(option, scalarText(entry.value, entry.key))
  }
  return params
}

export function parseStarRtkOgConfig(
  source: string,
  scope: StarRtkOgScope = 'postprocess',
): RtkLibExParameters {
  const { common, scoped } = readProfile(source)
  return solverParameters([...common, ...scoped[scope]])
}

export function readStarRtkOgRuntimeOptions(
  source: string,
  scope: StarRtkOgScope,
): RtkLibExParameters {
  const { scoped } = readProfile(source)
  return Object.fromEntries(
    scoped[scope]
      .filter(({ key }) => runtimeGroup(scope, key))
      .map(({ key, value }) => [key, scalarText(value, key)]),
  )
}

export function mergeStarRtkOgRuntimeOptions(
  source: string,
  options: RtkLibExParameters,
  scope: StarRtkOgScope,
): string {
  const { document, scoped } = readProfile(source)
  for (const [key, input] of Object.entries(options)) {
    const group = runtimeGroup(scope, key)
    if (!group || typeof input !== 'string' || /[\r\n\0]/.test(input))
      throw new Error(`无效的 StarRTK-OG 参数：${key}`)
    const existing = scoped[scope].find((entry) => entry.key === key)
    const integer = integerRuntimeOptions.has(key)
    let value: string | number = input
    if (integer || numberRuntimeOptions.has(key)) {
      if (!input.trim()) {
        if (existing)
          document.deleteIn(existing.group ? [scope, existing.group, key] : [scope, key])
        continue
      }
      const text = input.trim()
      value = Number(text)
      if (
        !(integer
          ? /^[+-]?\d+$/.test(text) && value >= -2147483648 && value <= 2147483647
          : numericValue.test(text) && Number.isFinite(value))
      ) {
        throw new Error(`无效的 StarRTK-OG 参数：${key}`)
      }
    }
    if (existing) existing.value.value = value
    else document.setIn([scope, group, key], value)
  }
  return document.toString()
}

export function rebaseStarRtkOgConfig(
  source: string,
  scope: StarRtkOgScope,
  resolvePath: (value: string) => string,
): string {
  const { document, common, scoped } = readProfile(source)
  const runtimeValues = new Map(
    scoped[scope].map(({ key, value }) => [key, scalarText(value, key)]),
  )
  for (const entry of [...common, ...scoped[scope]]) {
    const { key, value } = entry
    const path = scalarText(value, key)
    if (!path.trim() || path.includes('://')) continue
    const streamType = key.endsWith('-path')
      ? runtimeValues.get(key.replace(/-path$/, '-type'))
      : undefined
    const group = runtimeGroup(scope, key)
    const streamFile =
      scope === 'realtime' && group === 'streams' && (streamType === 'file' || streamType === '2')
    if (
      key.startsWith('file-') ||
      streamFile ||
      (scope === 'postprocess' &&
        group === 'inputs' &&
        ['rover', 'base', 'navigation', 'solution'].includes(key))
    ) {
      value.value = resolvePath(path)
    }
  }
  return document.toString()
}

export function starRtkIsSinglePoint(parameters?: RtkLibExParameters): boolean {
  const mode = parameters?.['pos1-posmode']?.trim()
  return mode === 'single' || mode === '0'
}

export function restoreStarRtkOgConfigContent(value: unknown): string {
  if (typeof value !== 'string') return ''
  try {
    parseStarRtkOgConfig(value)
    return value
  } catch {
    return ''
  }
}

export function restoreStarRtkOgParameters(value: unknown): RtkLibExParameters {
  const parameters: RtkLibExParameters = {}
  if (!value || typeof value !== 'object') return parameters
  for (const [key, raw] of Object.entries(value)) {
    const option = optionsByKey.get(key)
    // The workspace owns the output format selector.
    if (!option || option.key === 'out-solformat' || typeof raw !== 'string') continue
    try {
      parameters[option.key] = normalizeOption(option, raw)
    } catch {
      // Ignore obsolete or invalid values saved by earlier versions.
    }
  }
  return parameters
}

function yamlValue(option: RtkLibExOption, value: string): string | number {
  return option.format < 2 || (snrKey.test(option.key) && !value.includes(','))
    ? Number(value)
    : value
}

export function mergeStarRtkOgConfig(
  source: string,
  params: RtkLibExParameters,
  scope: StarRtkOgScope = 'postprocess',
): string {
  const { document, common, scoped } = readProfile(source)
  const edits = validateStarRtkOgParameters(params)
  const inherited = solverParameters([...common, ...scoped[scope]])
  if (!common.length && !document.has('postprocess') && !document.has('realtime')) {
    for (const option of STAR_RTK_OG_OPTIONS) {
      const value = option.defaultValue
      if (value) document.setIn([option.group, option.key], yamlValue(option, value))
    }
  }
  for (const [key, value] of Object.entries(edits)) {
    if (inherited[key] === value) continue
    const option = optionsByKey.get(key)!
    // An older spelling may appear after the canonical key. Edit the effective entry in place.
    const existing = scoped[scope].findLast((entry) => optionsByKey.get(entry.key)?.key === key)
    if (existing) {
      existing.value.value = yamlValue(option, value)
    } else {
      document.setIn([scope, option.group, key], yamlValue(option, value))
    }
  }
  return document.toString()
}

export function isStarRtkOgExecutable(path: string): boolean {
  const name = path.trim().split(/[\\/]/).pop() ?? ''
  return /^starrtk-og(?:[-_][^\\/]*)?(?:\.exe)?$/i.test(name)
}

export function starRtkMaxBaseAgeS(value: unknown = 1): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 120) {
    throw new Error('StarRTK-OG 最大基站龄期必须在 0 到 120 秒之间')
  }
  return value
}
