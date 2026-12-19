import { validateNmeaChecksum } from '../data/NmeaStreamParser'
import { fileFromGnssProfile } from './gnssProfilePath'
import { RtkSolutionParser, nmeaQualityToRtkQuality } from './RtkSolution'
import type { RtkPostTimeSpan } from './RtkPostProgress'
import {
  rtkLibExPositionMode,
  validateRtkLibExParameters,
  type RtkLibExParameters,
} from './RtkLibExConfig'
import {
  mergeStarRtkOgConfig,
  parseStarRtkOgConfig,
  inspectStarRtkOgConfig,
  starRtkIsSinglePoint,
  isStarRtkProfileFormat,
  starRtkFileFormat,
  validateStarRtkMovingBase,
  type StarRtkProfileFormat,
  type StarRtkOgConfigFields,
} from './StarRtkOgConfig'

export type RtkPostConstellation = 'G' | 'R' | 'E' | 'J' | 'C' | 'I'
// Keep the historical OpenGNSS identifier for existing saved settings.
export const RTK_POST_ENGINES = ['rtklib-ex', 'rnx2rtkp', 'starrtk'] as const
export type RtkPostEngine = (typeof RTK_POST_ENGINES)[number]
export const RTK_POST_ENGINE_LABELS: Readonly<Record<RtkPostEngine, string>> = {
  rnx2rtkp: 'OpenGNSS',
  starrtk: 'StarRTK-OG',
  'rtklib-ex': 'RTKLIB-EX',
}
export type RtkPostOutputFormat = StarRtkProfileFormat
export type StarRtkOutputFormat = RtkPostOutputFormat | 'yaml'
export type RtkPostTimeFormat = 'tow' | 'hms'

export interface RtkPostOptions {
  mode: number
  frequency: number
  solutionType: 0 | 1 | 2
  ambiguityResolution: 'off' | 'continuous' | 'instantaneous' | 'fix-and-hold'
  gloArMode: 'off' | 'on' | 'autocal' | 'fix-and-hold'
  bdsArEnabled: boolean
  arFilterEnabled: boolean
  basePositionMode: 'llh' | 'xyz' | 'single' | 'posfile' | 'rinexhead' | 'rtcm' | 'raw'
  constellations: RtkPostConstellation[]
  elevationMaskDeg: number
  ratioThreshold: number
  ratioMin: number
  ratioMax: number
  maxPosVar: number
  gloHwBiasM: number
  minLockCount: number
  arElevationMaskDeg: number
  minFixCount: number
  holdElevationMaskDeg: number
  dopplerSlipThresholdHz: number
  gfSlipThresholdM: number
  maxAgeS: number
  arResetOutageEpochs: number
  codeOutlierM: number
  phaseOutlierM: number
  filterIterations: number
  syncSolutionEnabled: boolean
  baselineLengthM: number
  baselineSigmaM: number
  minFixSats: number
  minHoldSats: number
  minDropSats: number
  holdAmbVar: number
  holdAmbGain: number
  errorRatioL1: number
  errorRatioL2: number
  errorRatioL5: number
  phaseErrorM: number
  phaseElevationErrorM: number
  phaseBaselineErrorM: number
  phaseSnrErrorM: number
  snrMaxDbHz: number
  receiverErrorM: number
  dopplerErrorHz: number
  initialBiasStdM: number
  initialIonoStdM: number
  initialTropStdM: number
  receiverAccelHorizontalMps2: number
  receiverAccelVerticalMps2: number
  processBiasM: number
  processIonoM: number
  processTropM: number
  clockStabilitySps: number
  startTime: string
  endTime: string
  intervalS: number | null
  outputFormat: RtkPostOutputFormat
  timeSystem: 'gpst' | 'utc'
  timeFormat: RtkPostTimeFormat
  timeDecimals: number
  outputStatus: 0 | 1 | 2
  traceLevel: number
}

export interface RtkPostSettings extends StarRtkOgConfigFields {
  engine?: RtkPostEngine
  starRtkUseProfileFormat?: boolean
  rtklibExParameters?: RtkLibExParameters
  executablePath: string
  roverObsPath: string
  baseObsPath: string
  navPaths: string[]
  configPath: string
  outputPath: string
  options: RtkPostOptions
  configContent?: string
}

export interface RtkPostRunRequest extends RtkPostSettings {
  runId: string
}

export interface RtkPostSaveConfigRequest {
  defaultPath: string
  content: string
  protectedPaths: string[]
  format?: 'conf' | 'yaml'
}

export interface RtkPostObservationSpans {
  rover: RtkPostTimeSpan | null
  base: RtkPostTimeSpan | null
}

export interface RtkPostSolutionSummary {
  format?: 'rtklib-pos' | 'nmea' | 'native'
  epochs: number
  fixed: number
  float: number
  sbas: number
  dgps: number
  single: number
  ppp: number
  other: number
  sizeBytes: number
  preview: string
}

export interface RtkPostRunResult {
  ok: boolean
  cancelled: boolean
  exitCode: number | null
  outputPath: string
  log: string
  error?: string
  warnings?: string[]
  solution?: RtkPostSolutionSummary
  progress?: RtkPostProgress
}

export interface RtkPostProgress {
  phase: 'preparing' | 'processing' | 'validating'
  percentage: number | null
  processingTime?: string
  processingMessage?: string
}

export interface RtkPostProgressEvent extends RtkPostProgress {
  runId: string
}

export interface RtkPostLogEvent {
  runId: string
  chunk: string
}

export const DEFAULT_RTKPOST_OPTIONS: Readonly<RtkPostOptions> = Object.freeze({
  mode: 2,
  frequency: 2,
  solutionType: 0,
  ambiguityResolution: 'continuous',
  gloArMode: 'off',
  bdsArEnabled: true,
  arFilterEnabled: true,
  basePositionMode: 'single',
  constellations: ['G', 'R'],
  elevationMaskDeg: 15,
  ratioThreshold: 3,
  ratioMin: 1,
  ratioMax: 3,
  maxPosVar: 1,
  gloHwBiasM: 0,
  minLockCount: 0,
  arElevationMaskDeg: 25,
  minFixCount: 4,
  holdElevationMaskDeg: 25,
  dopplerSlipThresholdHz: 0,
  gfSlipThresholdM: 0.05,
  maxAgeS: 15,
  arResetOutageEpochs: 20,
  codeOutlierM: 100,
  phaseOutlierM: 1,
  filterIterations: 1,
  syncSolutionEnabled: false,
  baselineLengthM: 0,
  baselineSigmaM: 0,
  minFixSats: 4,
  minHoldSats: 5,
  minDropSats: 10,
  holdAmbVar: 0.1,
  holdAmbGain: 0.01,
  errorRatioL1: 300,
  errorRatioL2: 300,
  errorRatioL5: 300,
  phaseErrorM: 0.005,
  phaseElevationErrorM: 0.005,
  phaseBaselineErrorM: 0,
  phaseSnrErrorM: 0.005,
  snrMaxDbHz: 50,
  receiverErrorM: 0,
  dopplerErrorHz: 1,
  initialBiasStdM: 30,
  initialIonoStdM: 0.03,
  initialTropStdM: 0.3,
  receiverAccelHorizontalMps2: 3,
  receiverAccelVerticalMps2: 1,
  processBiasM: 0.0001,
  processIonoM: 0.001,
  processTropM: 0.0001,
  clockStabilitySps: 5e-12,
  startTime: '',
  endTime: '',
  intervalS: null,
  outputFormat: 'llh',
  timeSystem: 'gpst',
  timeFormat: 'hms',
  timeDecimals: 3,
  outputStatus: 0,
  traceLevel: 0,
} satisfies RtkPostOptions)

export function createDefaultRtkPostSettings(): RtkPostSettings {
  return {
    executablePath: '',
    roverObsPath: '',
    baseObsPath: '',
    navPaths: [''],
    configPath: '',
    outputPath: '',
    options: {
      ...DEFAULT_RTKPOST_OPTIONS,
      constellations: [...DEFAULT_RTKPOST_OPTIONS.constellations],
    },
  }
}

export function defaultRtkPostOutputPath(
  roverObsPath: string,
  outputFormat: RtkPostOutputFormat,
  engine: RtkPostEngine = 'rnx2rtkp',
  separator?: string,
): string {
  const source = roverObsPath.trim().replace(/[?#].*$/, '')
  if (!source) return ''
  const withoutCompression = source.replace(/\.(?:gz|z)$/i, '')
  const extension = withoutCompression.match(/\.[^./\\]+$/)?.[0] ?? ''
  const base = extension ? withoutCompression.slice(0, -extension.length) : withoutCompression
  const suffix = engine === 'starrtk' ? '.starrtk' : engine === 'rtklib-ex' ? '.rtklib-ex' : ''
  return `${base}${suffix}.${starRtkFileFormat(outputFormat, separator)}`
}

export function rtkPostRequiresBase(
  request: Pick<RtkPostSettings, 'engine' | 'options' | 'rtklibExParameters'> &
    StarRtkOgConfigFields,
): boolean {
  if (request.engine === 'starrtk') {
    try {
      return !starRtkIsSinglePoint({
        ...parseStarRtkOgConfig(request.starRtkConfigContent ?? '', 'postprocess'),
        ...request.starRtkParameters,
      })
    } catch {
      return true // The run validator reports malformed config text separately.
    }
  }
  const mode =
    request.engine === 'rtklib-ex'
      ? rtkLibExPositionMode(request.rtklibExParameters)
      : request.options.mode
  return mode >= 1 && mode <= 6
}

function starRtkPostPaths(request: RtkPostSettings) {
  const { runtime, passthrough, parameters } = inspectStarRtkOgConfig(
    request.starRtkConfigContent ?? '',
    'postprocess',
  )
  const relative = !starRtkIsSinglePoint({ ...parameters, ...request.starRtkParameters })
  const rover = optionalPath(request.roverObsPath) || runtime.rover
  const base = relative ? optionalPath(request.baseObsPath) || runtime.base : ''
  const output = requiredPath(optionalPath(request.outputPath) || runtime.solution, '解决方案输出')
  requiredPath(request.executablePath, 'StarRTK-OG 可执行文件')
  const navigation = Array.isArray(request.navPaths)
    ? request.navPaths.map(optionalPath).filter(Boolean)
    : []
  if (!navigation.length && runtime.navigation) navigation.push(runtime.navigation)
  if (!isStarRtkProfileFormat(request.options?.outputFormat)) {
    throw new Error('StarRTK-OG 输出格式无效')
  }
  const format = request.starRtkUseProfileFormat
    ? parameters['out-solformat']
    : request.options.outputFormat
  validateStarRtkMovingBase(
    { ...parameters, ...request.starRtkParameters },
    !!format?.startsWith('moving-base'),
  )
  // Any positional argument makes OG ignore *all* profile inputs. Only supply a
  // complete replacement set when the user selected different input files.
  const fromProfile = (file: string | undefined, original: string | undefined) =>
    !file ||
    file === original ||
    (!!original && file === fileFromGnssProfile(request.starRtkConfigPath ?? '', original))
  const nativeInputs =
    navigation.length <= 1 &&
    fromProfile(rover, runtime.rover) &&
    fromProfile(base, runtime.base) &&
    fromProfile(navigation[0], runtime.navigation)
  const futureInputs = ['inputs', 'rover', 'navigation', 'base', 'pos1-posmode'].some((key) =>
    passthrough.has(key),
  )
  if (nativeInputs && (futureInputs || (rover && (!relative || base) && navigation.length))) {
    return { inputs: [], output }
  }
  requiredPath(rover, '流动站 RINEX OBS')
  if (relative && !base && !passthrough.has('pos1-posmode')) requiredPath(base, '基站 RINEX OBS')
  if (navigation.length !== 1) throw new Error('StarRTK-OG 需要一个 RINEX NAV 文件')
  return { inputs: [rover, ...(base ? [base] : []), navigation[0]], output }
}

export function validateRtkPostSettings(request: RtkPostSettings): void {
  if (request.engine === 'starrtk') starRtkPostPaths(request)
  else buildRtkPostArgs(request)
}

export function buildRtkPostArgs(request: RtkPostRunRequest | RtkPostSettings): string[] {
  if (request.engine === 'starrtk') {
    const { inputs, output } = starRtkPostPaths(request)
    const args = ['post', '-k', requiredPath(request.configPath, 'StarRTK-OG YAML'), '-o', output]
    appendRtkPostTimeArgs(args, request.options)
    return [...args, ...inputs]
  }
  const rover = requiredPath(request.roverObsPath, '流动站 RINEX OBS')
  const output = requiredPath(request.outputPath, '解决方案输出')
  const options = request.options
  const rtklibEx = request.engine === 'rtklib-ex'
  if (request.engine !== undefined && request.engine !== 'rnx2rtkp' && !rtklibEx) {
    throw new Error('后处理引擎无效')
  }
  if (!options) throw new Error('解算参数无效')
  if (rtklibEx) {
    requiredPath(request.executablePath, 'RTKLIB-EX 可执行文件')
    validateRtkLibExParameters(request.rtklibExParameters ?? {})
  }
  const relative = rtkPostRequiresBase(request)
  const base = relative ? requiredPath(request.baseObsPath, '基站 RINEX OBS') : ''
  if (!Array.isArray(request.navPaths)) throw new Error('导航文件列表无效')
  const nav = request.navPaths.filter((path) => path.trim()).map((path) => path.trim())
  if (nav.length === 0) throw new Error('请至少选择一个导航文件（RINEX NAV/GNAV/HNAV）')
  const inputPaths = [rover, ...(base ? [base] : []), ...nav]
  if (inputPaths.length > 16) throw new Error('rnx2rtkp 最多支持 16 个输入文件')

  const args: string[] = []
  const config = optionalPath(request.configPath)
  if (config) args.push('-k', config)
  args.push('-o', output)
  // EX and OpenGNSS both call their binary rnx2rtkp. Only OpenGNSS gets the
  // OpenGNSS form's CLI overrides. EX uses its own effective .conf verbatim.
  if (rtklibEx) {
    appendRtkPostTimeArgs(args, options)
    return [...args, ...inputPaths]
  }
  if (!Number.isInteger(options.mode) || options.mode < 0 || options.mode > 9) {
    throw new Error('定位模式无效')
  }
  if (![1, 2, 3, 4].includes(options.frequency)) throw new Error('频点数无效')
  if (![0, 1, 2].includes(options.solutionType)) throw new Error('解算方向无效')
  if (!['llh', 'xyz', 'enu', 'nmea'].includes(options.outputFormat)) {
    throw new Error('输出格式无效')
  }
  if (!['gpst', 'utc'].includes(options.timeSystem)) throw new Error('时间系统无效')
  if (!['tow', 'hms'].includes(options.timeFormat)) throw new Error('时间格式无效')
  if (![0, 1, 2].includes(options.outputStatus)) throw new Error('状态输出级别无效')
  assertRange(options.elevationMaskDeg, 0, 90, '高度截止角')
  assertRange(options.ratioThreshold, 0, 999, '模糊度 Ratio 阈值')
  assertIntegerRange(options.timeDecimals, 0, 9, '时间小数位')
  assertIntegerRange(options.traceLevel, 0, 5, '调试跟踪级别')
  if (!Array.isArray(options.constellations) || options.constellations.length === 0) {
    throw new Error('请至少选择一个卫星导航系统')
  }
  const constellations = [...new Set(options.constellations)]
  if (constellations.some((item) => !['G', 'R', 'E', 'J', 'C', 'I'].includes(item))) {
    throw new Error('卫星导航系统选项无效')
  }

  args.push('-p', String(options.mode), '-f', String(options.frequency))
  args.push('-m', String(options.elevationMaskDeg), '-sys', constellations.join(','))
  args.push('-v', String(options.ratioThreshold))
  if (options.solutionType === 1) args.push('-b')
  if (options.solutionType === 2) args.push('-c')
  if (options.ambiguityResolution === 'instantaneous') args.push('-i')
  else if (options.ambiguityResolution === 'fix-and-hold') args.push('-h')
  else if (!['off', 'continuous'].includes(options.ambiguityResolution)) {
    throw new Error('模糊度固定模式无效')
  }

  if (options.outputFormat === 'xyz') args.push('-e')
  else if (options.outputFormat === 'enu') args.push('-a')
  else if (options.outputFormat === 'nmea') args.push('-n')
  if (options.timeSystem === 'utc') args.push('-u')
  if (options.timeFormat === 'hms') args.push('-t')
  args.push('-d', String(options.timeDecimals))
  args.push('-y', String(options.outputStatus), '-x', String(options.traceLevel))

  appendRtkPostTimeArgs(args, options)
  return [...args, ...inputPaths]
}

function appendRtkPostTimeArgs(args: string[], options: RtkPostOptions): void {
  const start = optionalTime(options.startTime, '开始时间')
  const end = optionalTime(options.endTime, '结束时间')
  if (start && end && start.epochMs >= end.epochMs) throw new Error('结束时间必须晚于开始时间')
  if (start) args.push('-ts', start.date, start.time)
  if (end) args.push('-te', end.date, end.time)
  if (options.intervalS !== null) {
    assertRange(options.intervalS, 0.000001, 86400, '历元间隔')
    args.push('-ti', String(options.intervalS))
  }
}

export function buildStarRtkPostConfig(request: RtkPostSettings): string {
  const source = request.starRtkConfigContent ?? ''
  const keepFormat =
    request.starRtkUseProfileFormat ??
    inspectStarRtkOgConfig(source, 'postprocess').passthrough.has('out-solformat')
  return mergeStarRtkOgConfig(
    source,
    {
      ...request.starRtkParameters,
      ...(keepFormat ? {} : { 'out-solformat': request.options.outputFormat }),
    },
    'postprocess',
  )
}

export class RtkPostSolutionParser {
  private readonly coordinateParser: RtkSolutionParser
  private readonly headerLines: string[] = []
  private readonly solutionLines: string[] = []
  private readonly summary: RtkPostSolutionSummary = {
    epochs: 0,
    fixed: 0,
    float: 0,
    sbas: 0,
    dgps: 0,
    single: 0,
    ppp: 0,
    other: 0,
    sizeBytes: 0,
    preview: '',
  }

  public constructor(outputFormat: RtkPostOutputFormat, timeFormat: RtkPostTimeFormat) {
    this.coordinateParser = new RtkSolutionParser({
      format: outputFormat === 'nmea' ? 'llh' : outputFormat,
      timeFormat,
    })
  }

  public addLine(line: string): void {
    const text = line.trimEnd()
    const trimmed = text.trim()
    if (!trimmed) return
    if (trimmed.startsWith('%')) {
      this.coordinateParser.addLine(trimmed)
      if (this.headerLines.length < 8) this.headerLines.push(text)
      return
    }
    const quality = this.readQuality(trimmed)
    if (quality === null) return
    this.summary.format ??= trimmed.startsWith('$') ? 'nmea' : 'rtklib-pos'
    this.summary.epochs++
    if (quality === 1) this.summary.fixed++
    else if (quality === 2) this.summary.float++
    else if (quality === 3) this.summary.sbas++
    else if (quality === 4) this.summary.dgps++
    else if (quality === 5) this.summary.single++
    else if (quality === 6) this.summary.ppp++
    else this.summary.other++
    if (this.solutionLines.length < 48) this.solutionLines.push(text)
  }

  public finish(sizeBytes: number): RtkPostSolutionSummary {
    return {
      ...this.summary,
      sizeBytes,
      preview: [...this.headerLines, ...this.solutionLines].join('\n'),
    }
  }

  private readQuality(line: string): number | null {
    // A -k config can select NMEA even when the UI's default is LLH.
    if (line.startsWith('$')) {
      if (!/^\$[A-Z]{2}GGA,/.test(line) || !validateNmeaChecksum(line)) return null
      const fields = line.split(',')
      if (!fields[1] || !fields[2] || !fields[4]) return null
      const quality = validQuality(fields[6])
      return quality === null ? null : nmeaQualityToRtkQuality(quality)
    }
    return (
      this.coordinateParser.addLine(line)?.quality ?? this.coordinateParser.lastGap?.quality ?? null
    )
  }
}

function validQuality(value: string | undefined): number | null {
  if (!value || !/^\d+$/.test(value)) return null
  const quality = Number(value)
  return quality >= 0 && quality <= 9 ? quality : null
}

function requiredPath(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`请设置${label}路径`)
  return value.trim()
}

function optionalPath(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function assertRange(value: number, min: number, max: number, label: string): void {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${label}必须在 ${min} 到 ${max} 之间`)
  }
}

function assertIntegerRange(value: number, min: number, max: number, label: string): void {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${label}必须是 ${min} 到 ${max} 之间的整数`)
  }
}

function optionalTime(
  value: string,
  label: string,
): { date: string; time: string; epochMs: number } | null {
  if (!value.trim()) return null
  const match = value
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}(?:\.\d{1,3})?))?$/)
  if (!match) throw new Error(`${label}格式应为 YYYY-MM-DDTHH:mm:ss`)
  const [, year, month, day, hour, minute, second = '0'] = match
  const secondNumber = Number(second)
  const epochMs = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Math.floor(secondNumber),
    Math.round((secondNumber % 1) * 1000),
  )
  const date = new Date(epochMs)
  if (
    date.getUTCFullYear() !== Number(year) ||
    date.getUTCMonth() !== Number(month) - 1 ||
    date.getUTCDate() !== Number(day) ||
    Number(hour) > 23 ||
    Number(minute) > 59 ||
    secondNumber >= 60
  ) {
    throw new Error(`${label}不是有效时间`)
  }
  return {
    date: `${year}/${month}/${day}`,
    time: `${hour}:${minute}:${second.padStart(2, '0')}`,
    epochMs,
  }
}
