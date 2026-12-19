// GNSS-Raw 全局单例状态（对齐 useMcapPlayer 的模块级单例模式）：
// 持有解码 Worker、加载进度与列式数据集，所有 GNSS-Raw 面板共享。
// 支持 RTCM 二进制流（单文件）与 RINEX 文本（obs/nav 多文件合并）。
import { alignObservationTime } from '@/core/gnssraw/ObservationCalendar'
import {
  readProtocol,
  type MixedInput,
  type MixedObserver,
  type MixedSummary,
} from '@/core/data/MixedGnss'
import { GnssFileDecode } from '@/core/gnssraw/GnssFileDecode'
import { readBytes, type BinarySource } from '@/core/file/BinarySource'
import { ref, shallowRef } from 'vue'
import {
  classifyRinexFile,
  detectGnssRawKind,
  isRtcmFileName,
  readRtcmFromFile,
  readRtcmFromPath,
  sniffRtcm,
  type LoadedRtcmBytes,
} from '@/core/gnssraw/RtcmFileAccess'
import type { GnssRawDataset, GnssRawKind, GnssStreamStats } from '@/core/gnssraw/types'
import type { AppHandoffFile } from '@/core/handoff/AppHandoff'
import { RecentInputFiles } from '@/core/file/RecentInputFiles'
import { JsonStorage } from '@/core/storage/JsonStorage'

export type GnssRawStatus = 'idle' | 'loading' | 'ready' | 'error'
export interface RnxOutputFile {
  name: string
  data: Uint8Array
}
export type GnssRawSourceFile = Pick<AppHandoffFile, 'path' | 'role' | 'format' | 'sizeBytes'> & {
  name: string
}
export interface GnssRawFileInfo {
  name: string
  path?: string
  sizeBytes: number
  count: number
  stream?: boolean
  /** RINEX handoff needs every source path, not only the first display name. */
  sourceFiles?: GnssRawSourceFile[]
}

const status = ref<GnssRawStatus>('idle')
const errorText = ref('')
const kind = ref<GnssRawKind | null>(null)
const fileInfo = ref<GnssRawFileInfo | null>(null)
const progress = ref<{ done: number; total: number } | null>(null)
const liveStats = shallowRef<GnssStreamStats | null>(null)
const dataset = shallowRef<GnssRawDataset | null>(null)

const recentStore = new RecentInputFiles(new JsonStorage(localStorage))

let worker: Worker | null = null
let loadSeq = 0
let decoding: GnssFileDecode | undefined
let sourceFile: BinarySource | null = null
let mixedInput: MixedInput | undefined
let cancelConversion: (() => void) | undefined

// new Worker(new URL(...)) 必须保持直接嵌套：Vite 构建期只识别这种模式来打包 Worker，
// 抽成函数会导致 Worker 未被编译（.ts 源码被当静态资源内联为 data URL），生产环境启动失败。
function ensureWorker(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('../core/gnssraw/rtcm.worker.ts', import.meta.url), {
    type: 'module',
  })
  return worker
}

function teardownWorker(): void {
  worker?.terminate()
  worker = null
  decoding?.cancel()
  decoding = undefined
  cancelConversion?.()
  cancelConversion = undefined
}

async function startLoad(
  loadKind: GnssRawKind,
  items: LoadedRtcmBytes[],
  mixed?: { input: MixedInput; observer: MixedObserver },
): Promise<boolean> {
  const seq = ++loadSeq
  teardownWorker()
  status.value = 'loading'
  errorText.value = ''
  kind.value = loadKind
  const sourceFiles: GnssRawSourceFile[] =
    loadKind === 'rnx'
      ? items.flatMap((item) => {
          if (!item.path) return []
          const type = classifyRinexFile(item.name, item.head)
          if (type === 'unknown') return []
          return [
            {
              name: item.name,
              path: item.path,
              role:
                type === 'observation' ? ('rover-observation' as const) : ('navigation' as const),
              format: 'rinex' as const,
              sizeBytes: item.sizeBytes,
            },
          ]
        })
      : []
  fileInfo.value = {
    name: items[0].name,
    path: items[0].path,
    sizeBytes: items.reduce((sum, item) => sum + item.sizeBytes, 0),
    count: items.length,
    ...(loadKind === 'rnx' ? { sourceFiles } : {}),
  }
  progress.value = { done: 0, total: items.length }
  liveStats.value = null
  dataset.value = null
  sourceFile = loadKind === 'rtcm' ? items[0].source : null
  mixedInput = mixed?.input
  for (const item of items) {
    if (item.path) {
      recentStore.record({ path: item.path, name: item.name, sizeBytes: item.sizeBytes })
    }
  }

  const worker = ensureWorker()
  const decoder = new GnssFileDecode(worker, (done, total, stats) => {
    if (seq !== loadSeq) return
    progress.value = { done, total }
    if (stats) liveStats.value = stats
  })
  decoding = decoder
  try {
    const result = await decoder.decode(loadKind, items, mixed?.observer)
    if (seq !== loadSeq) return false
    const summary = mixed?.input.summary
    if (summary) summary.unresolvedWeek = !alignObservationTime(result, summary)
    dataset.value = result
    status.value = 'ready'
    return true
  } catch (error) {
    if (seq !== loadSeq) return false
    mixedInput = undefined
    sourceFile = null
    status.value = 'error'
    errorText.value = error instanceof Error ? error.message : String(error)
    return false
  } finally {
    if (seq === loadSeq) {
      progress.value = null
      decoding = undefined
      teardownWorker()
    }
  }
}

async function loadInputs(files: Array<File | string>, forcedKind?: GnssRawKind) {
  if (!files.length) return false
  const seq = ++loadSeq
  teardownWorker()
  status.value = 'loading'
  sourceFile = null
  try {
    const items: LoadedRtcmBytes[] = []
    for (const file of files) {
      items.push(await (typeof file === 'string' ? readRtcmFromPath(file) : readRtcmFromFile(file)))
      if (seq !== loadSeq) return false
    }
    return await loadItems(items, forcedKind)
  } catch (error) {
    if (seq !== loadSeq) return false
    status.value = 'error'
    errorText.value = error instanceof Error ? error.message : String(error)
    return false
  }
}

async function loadItems(items: LoadedRtcmBytes[], forcedKind?: GnssRawKind): Promise<boolean> {
  const kinds = items.map((item) => forcedKind ?? detectGnssRawKind(item.name, item.head))
  const first = kinds[0]
  const fail = (text: string): boolean => {
    errorText.value = text
    status.value = 'error'
    fileInfo.value = {
      name: items[0].name,
      path: items[0].path,
      sizeBytes: items[0].sizeBytes,
      count: items.length,
    }
    return false
  }
  if (!first) return fail('无法识别的数据格式（既非 RTCM3 流，也非 RINEX 文件）')
  if (!kinds.every((itemKind) => itemKind === first)) {
    return fail('请一次加载同类型文件：RTCM 单文件，或 RINEX obs/nav 组合')
  }
  if (first === 'rtcm' && items.length > 1) return fail('RTCM 流文件请一次加载一个')
  return startLoad(first, items)
}

export function useGnssRaw() {
  async function loadMixed(input: MixedInput, observer: MixedObserver) {
    return startLoad(
      'rtcm',
      [
        {
          name: input.name,
          path: input.path,
          sizeBytes: input.source.size,
          source: input.source,
          head: new Uint8Array(),
        },
      ],
      { input, observer },
    )
  }
  function startStream(name: string, summary?: MixedSummary): void {
    mixedInput = undefined
    const seq = ++loadSeq
    teardownWorker()
    status.value = 'loading'
    errorText.value = ''
    kind.value = 'rtcm'
    fileInfo.value = { name, sizeBytes: 0, count: 1, stream: true }
    progress.value = null
    liveStats.value = null
    dataset.value = null
    sourceFile = null
    const w = ensureWorker()
    w.onmessage = (event: MessageEvent) => {
      if (seq !== loadSeq) return
      const message = event.data
      if (message?.type === 'stream-started') status.value = 'ready'
      else if (message?.type === 'stream-update' || message?.type === 'done') {
        const result = message.dataset as GnssRawDataset
        if (summary) summary.unresolvedWeek = !alignObservationTime(result, summary)
        dataset.value = result
        status.value = 'ready'
        if (message.type === 'done') teardownWorker()
      } else if (message?.type === 'error') {
        status.value = 'error'
        errorText.value = String(message.message ?? 'decode failed')
      }
    }
    w.onerror = (event) => {
      if (seq === loadSeq) {
        status.value = 'error'
        errorText.value = event.message || 'decoder failed'
      }
    }
    w.postMessage({ type: 'stream-start', buffers: [] })
  }

  function appendStream(bytes: Uint8Array): void {
    if (!worker || !fileInfo.value?.stream || status.value === 'error') return
    fileInfo.value = { ...fileInfo.value, sizeBytes: fileInfo.value.sizeBytes + bytes.byteLength }
    const buffer = bytes.slice().buffer as ArrayBuffer
    worker.postMessage({ type: 'stream-push', buffers: [buffer] }, [buffer])
  }

  function stopStream(): void {
    if (worker && fileInfo.value?.stream) worker.postMessage({ type: 'stream-stop', buffers: [] })
  }
  /** 浏览器 File 对象（拖拽 / input[type=file]）；RINEX 可多选（obs+nav）。 */
  async function loadFromFiles(files: File[], forcedKind?: GnssRawKind): Promise<boolean> {
    return loadInputs(files, forcedKind)
  }

  /** 单 File 兼容入口。 */
  async function loadFromFile(file: File): Promise<boolean> {
    return loadFromFiles([file])
  }

  /** 本地路径（Electron 对话框 / 最近文件）；RINEX 可多个（obs+nav）。 */
  async function loadFromPaths(paths: string[], forcedKind?: GnssRawKind): Promise<boolean> {
    return loadInputs(paths, forcedKind)
  }

  /** 单路径兼容入口。 */
  async function loadFromPath(path: string): Promise<boolean> {
    return loadFromPaths([path])
  }

  /**
   * 将当前 RTCM 源转换为 RINEX 文件集（obs+nav，RINEX 3.04）。
   * 一次性 Worker 内执行，不占用解码 Worker。
   */
  async function convertToRnx(): Promise<RnxOutputFile[]> {
    if (kind.value !== 'rtcm' || !sourceFile || status.value !== 'ready') {
      throw new Error('仅 RTCM 数据源可导出 RINEX')
    }
    const base = (fileInfo.value?.name ?? 'output').replace(/\.[^.]*$/, '') || 'output'
    if (cancelConversion) throw new Error('正在转换 RINEX')
    const seq = loadSeq
    const source = sourceFile
    const mixed = mixedInput
    let cancelled = false
    let rejectWorker: ((error: Error) => void) | undefined
    const cancel = () => {
      cancelled = true
      rejectWorker?.(new Error('转换已取消'))
    }
    cancelConversion = cancel
    const convertWorker = new Worker(new URL('../core/gnssraw/rtcm.worker.ts', import.meta.url), {
      type: 'module',
    })
    try {
      const valid = () => !cancelled && loadSeq === seq
      const buffer = mixed
        ? await readProtocol(mixed, 'rtcm3', valid)
        : (await readBytes(source, 0, source.size, valid)).buffer
      if (!valid()) throw new Error('转换已取消')
      return await new Promise<RnxOutputFile[]>((resolve, reject) => {
        rejectWorker = reject
        convertWorker.onmessage = (event: MessageEvent) => {
          const message = event.data
          if (message?.type === 'converted') resolve(message.files as RnxOutputFile[])
          else if (message?.type === 'error') reject(new Error(String(message.message)))
        }
        convertWorker.onerror = (event) =>
          reject(
            new Error(
              event.message?.trim() || 'RINEX 转换 Worker 启动失败，请刷新页面或重启应用后重试',
            ),
          )
        convertWorker.postMessage(
          { type: 'convert', buffers: [buffer], base, mixed: mixed?.summary },
          [buffer],
        )
      })
    } finally {
      if (cancelConversion === cancel) cancelConversion = undefined
      convertWorker.terminate()
    }
  }

  function reset(): void {
    loadSeq++
    mixedInput = undefined
    teardownWorker()
    status.value = 'idle'
    errorText.value = ''
    kind.value = null
    fileInfo.value = null
    progress.value = null
    liveStats.value = null
    dataset.value = null
    sourceFile = null
  }

  function recentFiles() {
    return recentStore.list()
  }

  return {
    status,
    errorText,
    kind,
    fileInfo,
    progress,
    liveStats,
    dataset,
    loadFromFile,
    loadMixed,
    usesMixedInput: (input: MixedInput) => mixedInput === input && status.value === 'ready',
    startStream,
    appendStream,
    stopStream,
    loadFromFiles,
    loadFromPath,
    loadFromPaths,
    convertToRnx,
    reset,
    recentFiles,
    isRtcmFileName,
    sniffRtcm,
  }
}
