import { RTKLIB_EX_OPTION_ROWS } from './RtkLibExOptionSchema'
import type { RtkSolutionTimeSystem } from './RtkSolution'

export type RtkLibExParameters = Record<string, string>
export type RtkLibExOutputFormat = 'llh' | 'xyz' | 'enu' | 'nmea'

export interface RtkLibExOption {
  key: string
  legacyKey?: string
  group: string
  format: 0 | 1 | 2 | 3
  defaultValue: string
  detail: string
  choices: { code: string; label: string }[]
}

const legacyKeys = new Map([['pos2-rejphase', 'pos2-rejionno']])

export const RTKLIB_EX_OPTIONS: readonly RtkLibExOption[] = RTKLIB_EX_OPTION_ROWS.map(
  ([key, format, defaultValue, detail]) => ({
    key,
    legacyKey: legacyKeys.get(key),
    group: key.split('-', 1)[0],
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

function optionIndex(options: readonly RtkLibExOption[]): Map<string, RtkLibExOption> {
  const index = new Map<string, RtkLibExOption>()
  for (const option of options) {
    index.set(option.key, option)
    if (option.legacyKey) index.set(option.legacyKey, option)
  }
  return index
}

const optionsByKey = optionIndex(RTKLIB_EX_OPTIONS)
const textLimits = new Map([
  ['ant1-anttype', 63],
  ['ant2-anttype', 63],
  ['out-fieldsep', 63],
  ['misc-rnxopt1', 255],
  ['misc-rnxopt2', 255],
  ['misc-pppopt', 255],
])

function optionFor(key: string): RtkLibExOption | undefined {
  return optionsByKey.get(key)
}

function normalizeOption(option: RtkLibExOption, input: string): string {
  if (/[\r\n\0#]/.test(input)) throw new Error(`Invalid RTKLIB-EX value: ${option.key}`)
  const value = input.trim()
  if (option.format === 3) {
    const choice = option.choices.find(({ code, label }) => code === value || label === value)
    if (choice) return choice.label
  } else if (option.format === 2) {
    // RTKLIB-EX copies these values into fixed-size native buffers.
    if (new TextEncoder().encode(value).length <= (textLimits.get(option.key) ?? 1023)) return value
  } else {
    const number = Number(value)
    const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/
    if (option.format === 1 && decimal.test(value) && Number.isFinite(number)) return String(number)
    if (
      option.format === 0 &&
      /^[+-]?\d+$/.test(value) &&
      number >= -2147483648 &&
      number <= 2147483647
    )
      return String(number)
  }
  throw new Error(`Invalid RTKLIB-EX value: ${option.key} = ${value}`)
}

export function parseRtkLibExConfig(
  source: string,
  options: readonly RtkLibExOption[] = RTKLIB_EX_OPTIONS,
): RtkLibExParameters {
  const parameters: RtkLibExParameters = {}
  const index = optionIndex(options)
  for (const rawLine of source.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const match = /^\s*([\w-]+)\s*=(.*)$/.exec(rawLine.split('#', 1)[0])
    const option = match && index.get(match[1])
    if (option && match) parameters[option.key] = normalizeOption(option, match[2])
  }
  return parameters
}

export function restoreRtkLibExParameters(
  value: unknown,
  options: readonly RtkLibExOption[] = RTKLIB_EX_OPTIONS,
): RtkLibExParameters {
  const parameters: RtkLibExParameters = {}
  if (!value || typeof value !== 'object') return parameters
  const index = optionIndex(options)
  for (const [key, raw] of Object.entries(value)) {
    const option = index.get(key)
    if (option && typeof raw === 'string') {
      try {
        parameters[option.key] = normalizeOption(option, raw)
      } catch {
        // Ignore obsolete or invalid values saved by an older local build.
      }
    }
  }
  return parameters
}

export function validateRtkLibExParameters(
  params: RtkLibExParameters,
  options: readonly RtkLibExOption[] = RTKLIB_EX_OPTIONS,
): RtkLibExParameters {
  const normalized: RtkLibExParameters = {}
  const index = optionIndex(options)
  for (const [key, raw] of Object.entries(params)) {
    const option = index.get(key)
    if (!option || typeof raw !== 'string') throw new Error(`Unknown GNSS option: ${key}`)
    normalized[option.key] = normalizeOption(option, raw)
  }
  return normalized
}

export function buildRtkLibExConfig(
  params: RtkLibExParameters,
  options: readonly RtkLibExOption[] = RTKLIB_EX_OPTIONS,
): string {
  const values = validateRtkLibExParameters(params, options)
  const lines = [options === RTKLIB_EX_OPTIONS ? '# RTKLIB-EX 2.5.1' : '# StarRTK-OG']
  for (const option of options) {
    const value = values[option.key] ?? option.defaultValue
    if (value || Object.hasOwn(values, option.key)) lines.push(`${option.key}=${value}`)
  }
  return lines.join('\n') + '\n'
}

export function mergeRtkLibExConfig(
  source: string,
  params: RtkLibExParameters,
  options: readonly RtkLibExOption[] = RTKLIB_EX_OPTIONS,
): string {
  const generated = buildRtkLibExConfig(params, options).trimEnd()
  const knownKeys = new Set<string>()
  for (const option of options) {
    knownKeys.add(option.key)
    if (option.legacyKey) knownKeys.add(option.legacyKey)
  }
  const retained: string[] = []
  for (const line of source.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z][\w-]*)\s*=/)
    if (!match || !knownKeys.has(match[1].toLowerCase())) retained.push(line)
  }
  while (retained.at(-1) === '') retained.pop()
  return `${generated}${retained.length ? `\n${retained.join('\n')}` : ''}\n`
}

export function rtkLibExPositionMode(params?: RtkLibExParameters): number {
  const option = optionsByKey.get('pos1-posmode')!
  const raw = params?.[option.key] ?? option.defaultValue
  return Number(option.choices.find(({ code, label }) => code === raw || label === raw)?.code ?? 2)
}

export function rtkLibExOutputFormat(params?: RtkLibExParameters): RtkLibExOutputFormat {
  const option = optionsByKey.get('out-solformat')!
  const raw = params?.[option.key] ?? option.defaultValue
  const value = option.choices.find(({ code, label }) => code === raw || label === raw)?.label
  return value === 'xyz' || value === 'enu' || value === 'nmea' ? value : 'llh'
}

export function rtkLibExOutputTimeSystem(params: RtkLibExParameters): RtkSolutionTimeSystem {
  const option = optionsByKey.get('out-timesys')!
  const raw = params[option.key]
  const value = option.choices.find(({ code, label }) => code === raw || label === raw)?.label
  return value === 'utc' || value === 'jst' ? value : 'gpst'
}
