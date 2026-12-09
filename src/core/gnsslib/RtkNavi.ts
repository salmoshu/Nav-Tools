import type { RtkPostConstellation, RtkPostOptions } from './RtkPost'
import {
  createDefaultRtkNaviAdvancedOptions,
  RTKNAVI_ADVANCED_CONFIG,
  type RtkNaviAdvancedKey,
  type RtkNaviAdvancedOptions,
} from './RtkNaviAdvancedOptions'
import { serializeRtkPostConfigOption } from './RtkPostConfig'
import { NmeaRtkSolutionParser, towToCalendarTime } from './RtkSolution'
import {
  mergeStarRtkOgConfig,
  parseStarRtkOgConfig,
  readStarRtkOgRuntimeOptions,
  starRtkIsSinglePoint,
  starRtkMaxBaseAgeS,
  type StarRtkOgConfigFields,
  type StarRtkSolutionFormat,
} from './StarRtkOgConfig'

export type RtkNaviStreamType = 'serial' | 'file' | 'tcpsvr' | 'tcpcli' | 'ntripcli'
export type RtkNaviEngine = 'rtkrcv' | 'starrtk'
export type RtkNaviInputFormat =
  | 'rtcm2'
  | 'rtcm3'
  | 'oem4'
  | 'ubx'
  | 'swift'
  | 'hemis'
  | 'skytraq'
  | 'javad'
  | 'nvs'
  | 'binex'
  | 'rt17'
  | 'sbf'
  | 'sp3'

export interface RtkNaviInputStream {
  enabled: boolean
  type: RtkNaviStreamType
  path: string
  format: RtkNaviInputFormat
  timeTag: boolean
  replaySpeed: number
}

export interface RtkNaviOptions extends RtkNaviAdvancedOptions {
  mode: number
  frequency: number
  elevationMaskDeg: number
  ambiguityResolution: 'off' | 'continuous' | 'instantaneous' | 'fix-and-hold'
  constellations: RtkPostConstellation[]
  baseConfigPath: string
  basePositionMode: 'rtcm' | 'rinexhead' | 'llh'
  baseLatitudeDeg: number
  baseLongitudeDeg: number
  baseHeightM: number
}

export interface RtkNaviSettings extends StarRtkOgConfigFields {
  engine?: RtkNaviEngine
  starRtkSolutionFormat?: StarRtkSolutionFormat
  starRtkMaxBaseAgeS?: number
  starRtkReference?: { week?: number; secondsOfWeek?: number }
  executablePath: string
  outputPath: string
  inputs: RtkNaviInputStream[]
  options: RtkNaviOptions
  /** Advanced parameters explicitly changed in the UI; other config-file values are preserved. */
  advancedOptionOverrides: RtkNaviAdvancedKey[]
}

export interface RtkNaviStartRequest extends RtkNaviSettings {
  runId: string
}

export type RtkNaviRunState = 'idle' | 'running' | 'stopping' | 'stopped' | 'error'

export interface RtkNaviStatus {
  runId: string
  state: RtkNaviRunState
  outputPath: string
  pid?: number
  solutionFormat?: StarRtkSolutionFormat
  error?: string
}

export interface RtkNaviSolution {
  time: string
  latitude: number
  longitude: number
  height: number
  quality: number
  satellites: number
  age: number | null
  ratio: number | null
}

export interface RtkNaviSolutionEvent {
  /** Each record contains one POS row or the NMEA sentences for one epoch. */
  records?: string[]
  runId: string
  epochs: number
  qualityCounts: Record<number, number>
  solution: RtkNaviSolution
}

export interface RtkNaviLogEvent {
  runId: string
  chunk: string
}

export function createDefaultRtkNaviSettings(): RtkNaviSettings {
  return {
    executablePath: '',
    outputPath: '',
    advancedOptionOverrides: [],
    inputs: [
      createInput('file', true),
      createInput('ntripcli', false),
      createInput('tcpcli', false),
    ],
    options: {
      ...createDefaultRtkNaviAdvancedOptions(),
      mode: 2,
      frequency: 2,
      elevationMaskDeg: 15,
      ambiguityResolution: 'continuous',
      constellations: ['G', 'R'],
      baseConfigPath: '',
      basePositionMode: 'rtcm',
      baseLatitudeDeg: 0,
      baseLongitudeDeg: 0,
      baseHeightM: 0,
    },
  }
}

export function buildRtkNaviStreamPath(stream: RtkNaviInputStream): string {
  const streamPath = safeValue(stream.path, '输入流路径').trim()
  if (!streamPath) throw new Error('已启用的输入流必须设置路径')
  if (stream.type !== 'file') return streamPath
  if (!Number.isFinite(stream.replaySpeed) || stream.replaySpeed <= 0) {
    throw new Error('文件回放倍速必须大于 0')
  }
  return `${streamPath}${stream.timeTag ? '::T' : ''}${
    stream.replaySpeed === 1 ? '' : `::x${stream.replaySpeed}`
  }`
}

export function starRtkInputStreams(
  request: Pick<RtkNaviSettings, 'inputs'>,
): RtkNaviInputStream[] {
  if (!Array.isArray(request.inputs) || request.inputs.length > 2) {
    throw new Error('StarRTK-OG 最多支持两路 RTCM3 输入')
  }
  return request.inputs
}

export function starRtkRealtimeRequiresBase(request: StarRtkOgConfigFields): boolean {
  return !starRtkIsSinglePoint({
    ...parseStarRtkOgConfig(request.starRtkConfigContent ?? '', 'realtime'),
    ...request.starRtkParameters,
  })
}

export function buildRtkNaviConfig(
  request: RtkNaviSettings,
  outputPath: string,
  baseConfig?: string,
): string {
  if (request.engine === 'starrtk') {
    if (!request.executablePath.trim()) throw new Error('请设置 StarRTK-OG 可执行文件路径')
    const extension = request.starRtkSolutionFormat === 'nmea' ? '.nmea' : '.pos'
    if (!outputPath.trim().toLowerCase().endsWith(extension)) {
      throw new Error(`StarRTK-OG 输出文件扩展名必须为 ${extension}`)
    }
    starRtkLiveInputArgs(request)
    starRtkMaxBaseAgeS(request.starRtkMaxBaseAgeS)
    starRtkReferenceArgs(request.starRtkReference)
    return buildStarRtkRealtimeConfig(request)
  }
  if (request.engine !== undefined && request.engine !== 'rtkrcv')
    throw new Error('实时解算引擎无效')
  if (!Array.isArray(request.inputs) || request.inputs.length !== 3) {
    throw new Error('RTKNAVI 必须配置流动站、基站和改正数三路输入')
  }
  if (!request.inputs[0].enabled) throw new Error('流动站输入必须启用')
  const relative = request.options.mode >= 1 && request.options.mode <= 6
  if (relative && !request.inputs[1].enabled) {
    throw new Error('相对定位模式必须启用基站输入')
  }
  if (
    !Number.isInteger(request.options.mode) ||
    request.options.mode < 0 ||
    request.options.mode > 9
  ) {
    throw new Error('定位模式无效')
  }
  if (![1, 2, 3, 4].includes(request.options.frequency)) throw new Error('频点数无效')
  if (
    !Number.isFinite(request.options.elevationMaskDeg) ||
    request.options.elevationMaskDeg < 0 ||
    request.options.elevationMaskDeg > 90
  ) {
    throw new Error('高度截止角必须在 0 到 90 度之间')
  }
  if (
    !['off', 'continuous', 'instantaneous', 'fix-and-hold'].includes(
      request.options.ambiguityResolution,
    )
  ) {
    throw new Error('模糊度固定模式无效')
  }
  const navsys = navigationSystemMask(request.options.constellations)
  const output = safeValue(outputPath, '解决方案输出路径').trim()
  if (!output) throw new Error('解决方案输出路径无效')

  const lines = [
    'console-passwd =',
    'console-timetype =gpst',
    'console-soltype =deg',
    'console-solflag =3',
  ]
  for (const [index, stream] of request.inputs.entries()) {
    const slot = index + 1
    lines.push(`inpstr${slot}-type =${stream.enabled ? stream.type : 'off'}`)
    lines.push(`inpstr${slot}-path =${stream.enabled ? buildRtkNaviStreamPath(stream) : ''}`)
    lines.push(`inpstr${slot}-format =${stream.format}`)
  }
  lines.push(
    'inpstr2-nmeareq =off',
    'outstr1-type =file',
    `outstr1-path =${output}`,
    'outstr1-format =llh',
    'outstr2-type =off',
    'outstr2-path =',
    'outstr2-format =nmea',
    'logstr1-type =off',
    'logstr2-type =off',
    'logstr3-type =off',
    'misc-svrcycle =10',
    'misc-timeout =30000',
    'misc-reconnect =3000',
    'misc-nmeacycle =0',
    'misc-buffsize =32768',
    'misc-navmsgsel =all',
    'misc-startcmd =',
    'misc-stopcmd =',
    'file-cmdfile1 =',
    'file-cmdfile2 =',
    'file-cmdfile3 =',
    `pos1-posmode =${positionModeName(request.options.mode)}`,
    `pos1-frequency =${['', 'l1', 'l1+l2', 'l1+l2+l5', 'l1+l5'][request.options.frequency]}`,
    'pos1-soltype =forward',
    `pos1-elmask =${request.options.elevationMaskDeg}`,
    `pos1-navsys =${navsys}`,
    `pos2-armode =${request.options.ambiguityResolution}`,
    'out-solformat =llh',
    'out-outhead =on',
    'out-timesys =gpst',
    'out-timeform =hms',
    'out-timendec =3',
    'out-degform =deg',
    'out-outstat =off',
    'ant1-postype =single',
    `ant2-postype =${request.options.basePositionMode}`,
  )
  if (request.options.basePositionMode === 'llh') {
    assertRange(request.options.baseLatitudeDeg, -90, 90, '基站纬度')
    assertRange(request.options.baseLongitudeDeg, -180, 180, '基站经度')
    if (!Number.isFinite(request.options.baseHeightM)) throw new Error('基站高程无效')
    lines.push(
      `ant2-pos1 =${request.options.baseLatitudeDeg}`,
      `ant2-pos2 =${request.options.baseLongitudeDeg}`,
      `ant2-pos3 =${request.options.baseHeightM}`,
    )
  }
  // Defer merging until the service has read the actual config file. This preserves
  // existing advanced settings, including either spelling of aliased RTKLIB keys.
  const existingKeys = new Set(
    (baseConfig ?? '').split(/\r?\n/).flatMap((line) => {
      const match = line.match(/^\s*([A-Za-z][\w-]*)\s*=/)
      return match ? [match[1].toLowerCase()] : []
    }),
  )
  const overrides = new Set(request.advancedOptionOverrides ?? [])
  const advancedDefaults = createDefaultRtkNaviAdvancedOptions()
  for (const { key, configKeys } of RTKNAVI_ADVANCED_CONFIG) {
    if (typeof request.options[key] !== typeof advancedDefaults[key]) {
      throw new Error(`处理参数无效: ${configKeys[0]}`)
    }
    // The selected writers access only shared fields, which are present on RtkNaviOptions.
    const value = serializeRtkPostConfigOption(
      configKeys[0],
      request.options as unknown as RtkPostOptions,
    )
    if (request.options.baseConfigPath && baseConfig === undefined) continue
    if (configKeys.some((configKey) => existingKeys.has(configKey)) && !overrides.has(key)) continue
    lines.push(`${configKeys[0]} =${value}`)
  }
  return `${lines.join('\n')}\n`
}

export function buildStarRtkRealtimeConfig(request: RtkNaviSettings): string {
  return mergeStarRtkOgConfig(request.starRtkConfigContent ?? '', {
    ...request.starRtkParameters,
    'out-solformat': request.starRtkSolutionFormat === 'nmea' ? 'nmea' : 'llh',
  }, 'realtime')
}

function starRtkStreamSource(input: RtkNaviInputStream): string {
  if (!input?.enabled || input.format !== 'rtcm3') {
    throw new Error('StarRTK-OG 需要流动站和基站两路 RTCM3 输入')
  }
  const value = safeValue(input.path, 'RTCM3 输入路径').trim()
  if (!value) throw new Error('RTCM3 输入路径为空')
  if (input.type === 'file') {
    if (input.timeTag || input.replaySpeed !== 1 || value.includes('::')) {
      throw new Error('StarRTK-OG 原生回放不支持 ::T 或倍速')
    }
    return value
  }
  if (input.type === 'tcpcli') return value.startsWith('tcp://') ? value : `tcp://${value}`
  if (input.type === 'serial') {
    if (value.startsWith('serial://')) return value
    const legacy = value.match(/^([^:]+):(\d+)(?::8:n:1:off)?$/i)
    return legacy ? `serial://${legacy[1]}@${legacy[2]}` : `serial://${value}`
  }
  throw new Error('StarRTK-OG 仅支持文件、TCP 客户端和串口输入')
}

function starRtkLiveInputArgs(request: RtkNaviSettings): string[] {
  const inputs = starRtkInputStreams(request)
  const runtime = readStarRtkOgRuntimeOptions(request.starRtkConfigContent ?? '', 'realtime')
  const flags = starRtkRealtimeRequiresBase(request) ? ['--rover', '--base'] : ['--rover']
  return flags.flatMap((flag, index) => {
    const input = inputs[index]
    if (input?.enabled && input.path.trim()) return [flag, starRtkStreamSource(input)]
    const prefix = `inpstr${index + 1}`
    const type = runtime[`${prefix}-type`]
    if (type && type !== 'off' && type !== '0' && runtime[`${prefix}-path`]?.trim()) return []
    throw new Error(`StarRTK-OG 需要${index === 0 ? '流动站' : '基站'} RTCM3 输入`)
  })
}

export function buildStarRtkRtcmArgs(
  request: RtkNaviSettings,
  configPath: string,
  outputPath: string,
): string[] {
  return [
    'rtcm',
    ...starRtkLiveInputArgs(request),
    '-k',
    configPath,
    '-o',
    outputPath,
    ...(request.starRtkMaxBaseAgeS === undefined ? [] : [
      '--max-base-age', String(starRtkMaxBaseAgeS(request.starRtkMaxBaseAgeS)),
    ]),
    ...starRtkReferenceArgs(request.starRtkReference),
  ]
}

function starRtkReferenceArgs(reference: RtkNaviSettings['starRtkReference']): string[] {
  if (!reference) return []
  const { week, secondsOfWeek } = reference
  if (
    typeof week !== 'number' || !Number.isInteger(week) || week < 0 || week > 10000 ||
    typeof secondsOfWeek !== 'number' || !Number.isFinite(secondsOfWeek) ||
    secondsOfWeek < 0 || secondsOfWeek >= 604800
  ) {
    throw new Error('StarRTK-OG 回放参考时间需要有效的 GPS 周和周内秒')
  }
  return ['--reference', String(week), String(secondsOfWeek)]
}

export function parseRtkNaviSolutionRecord(record: string): RtkNaviSolution | null {
  if (record.startsWith('$')) {
    const parser = new NmeaRtkSolutionParser()
    for (const line of record.split(/\r?\n/)) {
      const result = parser.addLine(line)
      if (result) return result.solution
    }
    return null
  }
  const fields = record.trim().split(/\s+/)
  if (fields.length < 7) return null
  const time = /^\d{4}\/\d{2}\/\d{2}$/.test(fields[0])
    ? `${fields[0]} ${fields[1]}`
    // StarRTK-OG's realtime POS writer uses GPS week and seconds of week.
    : /^\d+$/.test(fields[0]) ? towToCalendarTime(Number(fields[0]), Number(fields[1])) : null
  if (!time) return null
  const latitude = Number(fields[2])
  const longitude = Number(fields[3])
  const height = Number(fields[4])
  const quality = Number(fields[5])
  const satellites = Number(fields[6])
  if (
    ![latitude, longitude, height, quality, satellites].every(Number.isFinite) ||
    !Number.isInteger(quality) ||
    quality < 0 ||
    quality > 9
  ) {
    return null
  }
  return {
    time,
    latitude,
    longitude,
    height,
    quality,
    satellites,
    age: optionalNumber(fields[13]),
    ratio: optionalNumber(fields[14]),
  }
}

function createInput(type: RtkNaviStreamType, enabled: boolean): RtkNaviInputStream {
  return { enabled, type, path: '', format: 'rtcm3', timeTag: true, replaySpeed: 1 }
}

function navigationSystemMask(constellations: RtkPostConstellation[]): number {
  if (!Array.isArray(constellations) || constellations.length === 0) {
    throw new Error('请至少选择一个卫星导航系统')
  }
  const bits: Record<RtkPostConstellation, number> = { G: 1, R: 4, E: 8, J: 16, C: 32, I: 64 }
  let mask = 0
  for (const constellation of new Set(constellations)) {
    if (!(constellation in bits)) throw new Error('卫星导航系统选项无效')
    mask |= bits[constellation]
  }
  return mask
}

function positionModeName(mode: number): string {
  const names = [
    'single',
    'dgps',
    'kinematic',
    'static',
    'static-start',
    'movingbase',
    'fixed',
    'ppp-kine',
    'ppp-static',
    'ppp-fixed',
  ]
  return names[mode]
}

function optionalNumber(value: string | undefined): number | null {
  if (value === undefined || value.trim() === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function safeValue(value: unknown, label: string): string {
  if (typeof value !== 'string') throw new Error(`${label}无效`)
  if (/[\r\n]/.test(value)) throw new Error(`${label}不能包含换行符`)
  return value
}

function assertRange(value: number, min: number, max: number, label: string): void {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${label}必须在 ${min} 到 ${max} 之间`)
  }
}
