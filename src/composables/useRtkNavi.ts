import { computed, reactive, ref, watch } from 'vue'
import {
  buildRtkNaviConfig,
  buildStarRtkRealtimeConfig,
  createDefaultRtkNaviSettings,
  type RtkNaviEngine,
  type RtkNaviInputStream,
  type RtkNaviLogEvent,
  type RtkNaviSettings,
  type RtkNaviSolution,
  type RtkNaviSolutionEvent,
  type RtkNaviStatus,
} from '@/core/gnsslib/RtkNavi'
import {
  mergeStarRtkOgRuntimeOptions,
  restoreStarRtkOgConfigContent,
  restoreStarRtkOgParameters,
  starRtkIsSinglePoint,
  starRtkMaxBaseAgeS,
  type StarRtkSolutionFormat,
} from '@/core/gnsslib/StarRtkOgConfig'
import { JsonStorage } from '@/core/storage/JsonStorage'
import { t } from '@/i18n'
import { parseRtkPostConfig } from '@/core/gnsslib/RtkPostConfig'
import type { RtkLibExParameters } from '@/core/gnsslib/RtkLibExConfig'
import {
  createDefaultRtkNaviAdvancedOptions,
  RTKNAVI_ADVANCED_CONFIG,
  type RtkNaviAdvancedKey,
} from '@/core/gnsslib/RtkNaviAdvancedOptions'
import type { SolverOptionKey, SolverOptionValue } from '@/core/gnsslib/GnssSolverOptions'
import { fileFromGnssProfile } from './gnssProfilePath'

interface RtkNaviFormSettings extends RtkNaviSettings {
  engine: RtkNaviEngine
  starRtk: {
    executablePath: string
    outputPath: string
    inputs: RtkNaviInputStream[]
    solutionFormat: StarRtkSolutionFormat
    maxBaseAgeS: number
    referenceWeek?: number
    referenceSeconds?: number
    configContent: string
    nativeParameters: RtkLibExParameters
    nativeConfigPath: string
  }
}

const STORAGE_KEY = 'nav-tools:gnsslib-rtknavi-v1'
const storage = new JsonStorage(localStorage)
const settings = reactive(loadSettings())
const isStarRtk = computed(() => settings.engine === 'starrtk')
const engineSettings = computed(() => (isStarRtk.value ? settings.starRtk : settings))
const isStarRtkSingle = computed(() =>
  isStarRtk.value && starRtkIsSinglePoint(settings.starRtk.nativeParameters),
)
const activeInputs = computed(() =>
  isStarRtk.value ? settings.starRtk.inputs.slice(0, isStarRtkSingle.value ? 1 : 2) : settings.inputs,
)
const solutionFormat = computed(() => (isStarRtk.value ? settings.starRtk.solutionFormat : 'pos'))
const status = ref<RtkNaviStatus>({ runId: '', state: 'idle', outputPath: '' })
const latestSolution = ref<RtkNaviSolution | null>(null)
const solutions = ref<RtkNaviSolution[]>([])
const epochs = ref(0)
const qualityCounts = ref<Record<number, number>>({})
const logText = ref('')
const errorText = ref('')
const configStatus = ref<'idle' | 'loading' | 'ready' | 'error'>('idle')
const configDetail = ref('')
let configRevision = 0
let pendingConfigRead: { path: string; promise: Promise<boolean> } | undefined
const running = computed(
  () => status.value.state === 'running' || status.value.state === 'stopping',
)
let activeRunId = ''
let startRevision = 0

watch(settings, (value) => storage.write(STORAGE_KEY, value), { deep: true })

window.ipcRenderer?.on('rtknavi-status', (_event, payload: RtkNaviStatus) => {
  if (activeRunId && payload.runId !== activeRunId) return
  status.value = payload
  errorText.value = payload.error ?? ''
  if (payload.state === 'stopped' || payload.state === 'error') activeRunId = ''
})
window.ipcRenderer?.on('rtknavi-solution', (_event, payload: RtkNaviSolutionEvent) => {
  if (payload.runId !== activeRunId) return
  latestSolution.value = payload.solution
  solutions.value = [...solutions.value.slice(-999), payload.solution]
  epochs.value = payload.epochs
  qualityCounts.value = payload.qualityCounts
})
window.ipcRenderer?.on('rtknavi-log', (_event, payload: RtkNaviLogEvent) => {
  if (payload.runId !== activeRunId || typeof payload.chunk !== 'string') return
  logText.value = (logText.value + payload.chunk).slice(-200_000)
})

export function useRtkNavi() {
  function requestSettings(): RtkNaviSettings {
    const files = engineSettings.value
    return {
      engine: settings.engine,
      executablePath: files.executablePath,
      outputPath: files.outputPath,
      inputs: activeInputs.value.map((stream) => ({ ...stream })),
      options: { ...settings.options, constellations: [...settings.options.constellations] },
      advancedOptionOverrides: [...settings.advancedOptionOverrides],
      ...(isStarRtk.value
        ? {
            starRtkSolutionFormat: settings.starRtk.solutionFormat,
            starRtkMaxBaseAgeS: settings.starRtk.maxBaseAgeS,
            ...(settings.starRtk.inputs.some((input) => input.type === 'file') &&
            (settings.starRtk.referenceWeek !== undefined || settings.starRtk.referenceSeconds !== undefined)
              ? { starRtkReference: {
                  week: settings.starRtk.referenceWeek,
                  secondsOfWeek: settings.starRtk.referenceSeconds,
                } }
              : {}),
            starRtkConfigContent: settings.starRtk.configContent,
            starRtkConfigPath: settings.starRtk.nativeConfigPath,
            starRtkParameters: { ...settings.starRtk.nativeParameters },
          }
        : {}),
    }
  }

  function updateStarRtkSolutionFormat(format: StarRtkSolutionFormat): void {
    if (settings.starRtk.solutionFormat === format) return
    settings.starRtk.solutionFormat = format
    settings.starRtk.outputPath = settings.starRtk.outputPath.replace(
      /\.(?:pos|nmea)$/i,
      `.${format}`,
    )
  }

  function applyStarRtkRuntimeOptions(options: RtkLibExParameters, sourcePath: string): void {
    const target = settings.starRtk
    target.inputs.forEach((input, index) => {
      const prefix = `inpstr${index + 1}`
      const type = options[`${prefix}-type`]
      if (type === 'serial' || type === '1') input.type = 'serial'
      else if (type === 'file' || type === '2') input.type = 'file'
      else if (type === 'tcpcli' || type === '4') input.type = 'tcpcli'
      else if (type !== undefined) return
      const path = options[`${prefix}-path`]
      if (path) input.path = input.type === 'file' ? fileFromGnssProfile(sourcePath, path) : path
    })
    if (options['max-base-age'] !== undefined) {
      const age = Number(options['max-base-age'])
      if (age >= 0 && age <= 120) target.maxBaseAgeS = age
    }
    if (options['reference-week'] !== undefined) {
      const week = Number(options['reference-week'])
      target.referenceWeek = Number.isInteger(week) && week >= 0 && week <= 10000 ? week : undefined
    }
    if (options['reference-sow'] !== undefined) {
      const sow = Number(options['reference-sow'])
      target.referenceSeconds = sow >= 0 && sow < 604800 ? sow : undefined
    }
  }

  async function saveStarRtkConfig(): Promise<string | null> {
    const save = window.electronAPI?.rtkPostSaveConfig
    if (!save) throw new Error(t('gnssRaw.rtkpost.desktopOnly'))
    const request = requestSettings()
    const inputPaths = request.inputs.filter((stream) => stream.type === 'file').map((stream) => stream.path)
    const replay = request.starRtkReference
    const runtime: RtkLibExParameters = {
      'max-base-age': String(settings.starRtk.maxBaseAgeS),
      'reference-week': replay?.week === undefined ? '' : String(replay.week),
      'reference-sow': replay?.secondsOfWeek === undefined ? '' : String(replay.secondsOfWeek),
    }
    for (let index = 0; index < 2; index++) {
      const stream = request.inputs[index]
      const prefix = `inpstr${index + 1}`
      runtime[`${prefix}-type`] = stream?.type ?? 'off'
      runtime[`${prefix}-path`] = stream?.path ?? ''
      runtime[`${prefix}-format`] = 'rtcm3'
    }
    const savedPath = await save({
      defaultPath: settings.starRtk.nativeConfigPath || 'starrtk-og.yaml',
      format: 'yaml',
      content: mergeStarRtkOgRuntimeOptions(buildStarRtkRealtimeConfig(request), runtime, 'realtime'),
      protectedPaths: [request.executablePath, request.outputPath, ...inputPaths].filter((item) => item.trim()),
    })
    if (savedPath) settings.starRtk.nativeConfigPath = savedPath
    return savedPath
  }

  function loadBaseConfig(): Promise<boolean> {
    const path = settings.options.baseConfigPath.trim()
    if (pendingConfigRead?.path === path) return pendingConfigRead.promise
    const revision = ++configRevision
    const promise = readBaseConfig(path, revision)
    pendingConfigRead = { path, promise }
    void promise.then(() => {
      if (pendingConfigRead?.promise === promise) pendingConfigRead = undefined
    })
    return promise
  }

  async function readBaseConfig(path: string, revision: number): Promise<boolean> {
    if (!path) {
      configStatus.value = 'idle'
      configDetail.value = ''
      return true
    }
    const api = window.electronAPI?.rtkPostReadConfig
    if (typeof api !== 'function') {
      configStatus.value = 'error'
      configDetail.value = t('gnssRaw.rtkpost.desktopOnly')
      return false
    }
    configStatus.value = 'loading'
    configDetail.value = ''
    try {
      const content = await api(path)
      if (typeof content !== 'string') throw new Error(t('gnssLib.rtknavi.configReadError'))
      if (revision !== configRevision || settings.options.baseConfigPath.trim() !== path)
        return false
      const parsed = parseRtkPostConfig(content)
      for (const key of [
        'mode',
        'frequency',
        'elevationMaskDeg',
        'ambiguityResolution',
        'constellations',
        'basePositionMode',
      ] as const) {
        const value = parsed.options[key]
        if (value === undefined) continue
        if (
          key === 'basePositionMode' &&
          value !== 'llh' &&
          value !== 'rinexhead' &&
          value !== 'rtcm'
        )
          continue
        Object.assign(settings.options, {
          [key]: key === 'constellations' && Array.isArray(value) ? [...value] : value,
        })
      }
      const defaults = createDefaultRtkNaviAdvancedOptions()
      const overrides = new Set(settings.advancedOptionOverrides)
      for (const { key } of RTKNAVI_ADVANCED_CONFIG) {
        if (overrides.has(key)) continue
        Object.assign(settings.options, { [key]: parsed.options[key] ?? defaults[key] })
      }
      configStatus.value = 'ready'
      configDetail.value = t('gnssLib.rtknavi.configLoaded')
      return true
    } catch (error) {
      if (revision !== configRevision || settings.options.baseConfigPath.trim() !== path)
        return false
      configStatus.value = 'error'
      configDetail.value = error instanceof Error ? error.message : String(error)
      return false
    }
  }

  function updateOption(key: SolverOptionKey, value: SolverOptionValue): void {
    Object.assign(settings.options, { [key]: value })
    if (RTKNAVI_ADVANCED_CONFIG.some((entry) => entry.key === key)) {
      const advancedKey = key as RtkNaviAdvancedKey
      if (!settings.advancedOptionOverrides.includes(advancedKey))
        settings.advancedOptionOverrides.push(advancedKey)
    }
  }

  async function restoreBaseConfig(): Promise<void> {
    const previous = [...settings.advancedOptionOverrides]
    settings.advancedOptionOverrides = []
    if (!(await loadBaseConfig())) settings.advancedOptionOverrides = previous
  }

  function resetOptions(): void {
    if (running.value || configStatus.value === 'loading') return
    if (isStarRtk.value) {
      settings.starRtk.maxBaseAgeS = starRtkMaxBaseAgeS()
      settings.starRtk.referenceWeek = undefined
      settings.starRtk.referenceSeconds = undefined
      settings.starRtk.configContent = ''
      settings.starRtk.nativeParameters = {}
      settings.starRtk.nativeConfigPath = ''
      updateStarRtkSolutionFormat('pos')
    } else {
      ++configRevision
      settings.options = createDefaultRtkNaviSettings().options
      settings.advancedOptionOverrides = []
      configStatus.value = 'idle'
      configDetail.value = ''
    }
  }

  async function start(requestRunId?: string): Promise<void> {
    if (running.value) return
    const revision = ++startRevision
    if (!isStarRtk.value && settings.options.baseConfigPath.trim()) {
      const loaded = await loadBaseConfig()
      if (revision !== startRevision) return
      if (!loaded) throw new Error(configDetail.value || t('gnssLib.rtknavi.configReadError'))
    }
    const runSettings = requestSettings()
    const format = runSettings.starRtkSolutionFormat ?? 'pos'
    buildRtkNaviConfig(runSettings, runSettings.outputPath || `rtknavi-current.${format}`)
    const api = window.electronAPI?.rtkNaviStart
    if (!api) throw new Error('RTKNAVI 仅可在 Electron 桌面端运行')
    const runId = requestRunId ?? crypto.randomUUID()
    activeRunId = runId
    latestSolution.value = null
    solutions.value = []
    epochs.value = 0
    qualityCounts.value = {}
    logText.value = ''
    errorText.value = ''
    status.value = {
      runId,
      state: 'running',
      outputPath: runSettings.outputPath,
      solutionFormat: format,
    }
    try {
      const result = await api({ ...runSettings, runId })
      if (activeRunId === runId) status.value = result
    } catch (error) {
      if (activeRunId !== runId) return
      activeRunId = ''
      const message = error instanceof Error ? error.message : String(error)
      status.value = { runId, state: 'error', outputPath: runSettings.outputPath, error: message }
      errorText.value = message
    }
  }

  async function stop(): Promise<void> {
    startRevision++
    if (!activeRunId) return
    const runId = activeRunId
    const result = await window.electronAPI?.rtkNaviStop?.(runId)
    if (result) status.value = result
    if (activeRunId === runId) activeRunId = ''
  }

  async function refreshStatus(): Promise<void> {
    const api = window.electronAPI?.rtkNaviStatus
    if (!api) return
    const result = await api()
    status.value = result
    if (result.state === 'running' || result.state === 'stopping') activeRunId = result.runId
  }

  function clearMonitor(): void {
    latestSolution.value = null
    solutions.value = []
    epochs.value = 0
    qualityCounts.value = {}
    logText.value = ''
    errorText.value = ''
  }

  return {
    settings,
    isStarRtk,
    isStarRtkSingle,
    engineSettings,
    activeInputs,
    solutionFormat,
    updateStarRtkSolutionFormat,
    applyStarRtkRuntimeOptions,
    saveStarRtkConfig,
    status,
    running,
    latestSolution,
    solutions,
    epochs,
    qualityCounts,
    logText,
    errorText,
    configStatus,
    configDetail,
    loadBaseConfig,
    restoreBaseConfig,
    resetOptions,
    updateOption,
    start,
    stop,
    refreshStatus,
    clearMonitor,
  }
}

function loadSettings(): RtkNaviFormSettings {
  const defaults = createDefaultRtkNaviSettings()
  const saved = storage.read<Partial<RtkNaviFormSettings> | null>(STORAGE_KEY, null)
  const stored = saved && typeof saved === 'object' ? saved : {}
  const starRtk = stored.starRtk
  let maxBaseAgeS = starRtkMaxBaseAgeS()
  try {
    maxBaseAgeS = starRtkMaxBaseAgeS(starRtk?.maxBaseAgeS)
  } catch {
    // Invalid saved values fall back to the native default.
  }
  const storedOptions: Partial<RtkNaviSettings['options']> =
    stored.options && typeof stored.options === 'object' ? stored.options : {}
  return {
    engine: stored.engine === 'starrtk' ? 'starrtk' : 'rtkrcv',
    starRtk: {
      executablePath: typeof starRtk?.executablePath === 'string' ? starRtk.executablePath : '',
      outputPath: typeof starRtk?.outputPath === 'string' ? starRtk.outputPath : '',
      inputs: [8881, 8882].map((port, index) => {
        const input = Array.isArray(starRtk?.inputs) ? starRtk.inputs[index] : undefined
        const type = input?.type
        const supported = type === 'serial' || type === 'file' || type === 'tcpcli'
        return {
          type: supported ? type : 'tcpcli',
          path: supported && typeof input?.path === 'string' ? input.path : `127.0.0.1:${port}`,
          timeTag: false,
          replaySpeed: 1,
          enabled: true,
          format: 'rtcm3',
        }
      }),
      solutionFormat: starRtk?.solutionFormat === 'nmea' ? 'nmea' : 'pos',
      maxBaseAgeS,
      referenceWeek: typeof starRtk?.referenceWeek === 'number' ? starRtk.referenceWeek : undefined,
      referenceSeconds: typeof starRtk?.referenceSeconds === 'number' ? starRtk.referenceSeconds : undefined,
      configContent: restoreStarRtkOgConfigContent(starRtk?.configContent),
      nativeParameters: restoreStarRtkOgParameters(starRtk?.nativeParameters),
      nativeConfigPath:
        typeof starRtk?.nativeConfigPath === 'string' && /\.ya?ml$/i.test(starRtk.nativeConfigPath)
          ? starRtk.nativeConfigPath : '',
    },
    executablePath: typeof stored.executablePath === 'string' ? stored.executablePath : '',
    outputPath: typeof stored.outputPath === 'string' ? stored.outputPath : '',
    advancedOptionOverrides: Array.isArray(stored.advancedOptionOverrides)
      ? stored.advancedOptionOverrides.filter((key): key is RtkNaviAdvancedKey =>
          RTKNAVI_ADVANCED_CONFIG.some((entry) => entry.key === key),
        )
      : [],
    inputs: defaults.inputs.map((input, index) => ({
      ...input,
      ...(Array.isArray(stored.inputs) ? stored.inputs[index] : undefined),
    })),
    options: {
      ...defaults.options,
      ...storedOptions,
      constellations: Array.isArray(storedOptions.constellations)
        ? [...storedOptions.constellations]
        : [...defaults.options.constellations],
    },
  }
}
