import { shallowRef, ref } from 'vue'
import {
  hasObservations,
  protocolBlock,
  scanMixedFile,
  type MixedProtocol,
  type MixedInput,
  type MixedSummary,
} from '@/core/data/MixedGnss'
import { useGnssRaw } from '../useGnssRaw'
import { solutionText, type MixedObserver } from '@/core/data/MixedGnss'
import { MixedTimeline } from '@/core/file/MixedTimeline'
import type { FileReplayCheckpoint } from '@/core/file/FilePlaybackService'
import { useConsole } from '../flow/useConsole'

export const mixedSummary = shallowRef<MixedSummary>()
export const mixedFile = shallowRef<MixedInput>()
export const mixedClock = ref<'tag' | 'gnss' | 'order' | 'live'>('live')
export const mixedExporting = ref(false)
export const mixedReady = ref(false)
export const mixedPaged = ref(false)

let nativeExport: MixedInput | undefined

export function clearMixedGnss() {
  if (nativeExport) window.electronAPI?.cancelMixedFile?.()
  mixedSummary.value = undefined
  mixedFile.value = undefined
  mixedReady.value = false
  mixedPaged.value = false
  mixedClock.value = 'live'
}

export function createMixedImport(
  input: MixedInput,
  options: {
    checkpoints?: FileReplayCheckpoint[]
    sampleInterval: number
    decodeRaw: boolean
    showMessages: boolean
    onError: (error: unknown) => void
  },
) {
  const timeline = new MixedTimeline(options.checkpoints)
  const messages = useConsole(true)
  const valid = () => mixedFile.value === input
  let currentPage: { start: number; end: number } | undefined
  let pageRequest = 0

  async function showPage(index: number) {
    if (!valid() || !options.showMessages || index < 0 || index >= timeline.length) return
    if (currentPage && currentPage.start <= index && index < currentPage.end) return
    const page = timeline.page(index)
    currentPage = page
    const request = ++pageRequest
    const isCurrent = () => valid() && request === pageRequest
    try {
      const frames = await timeline.readPage(input.source, page, isCurrent)
      if (!isCurrent()) return
      mixedPaged.value = page.start > 0 || page.end < timeline.length
      messages.clearMessages()
      messages.beginFileReplayMessages()
      frames.forEach((frame, i) => messages.addMixedFrame(frame, page.start + i, frame.elapsedMs))
      messages.endFileReplayMessages()
    } catch (error) {
      if (!isCurrent()) return
      currentPage = undefined
      throw error
    }
  }

  async function read(onChunk: (chunk: string) => void, progress: (percent: number) => void) {
    const observe: MixedObserver = (frames, summary) => {
      if (!valid()) throw new Error('混合文件导入已取消')
      for (const frame of frames) timeline.add(frame)
      const text = solutionText(frames)
      if (text) onChunk(text)
      input.summary = summary
      mixedSummary.value = { ...summary }
      progress((summary.totalBytes * 100) / input.source.size)
    }
    if (options.decodeRaw) {
      const store = useGnssRaw()
      const ok = await store.loadMixed(input, observe)
      if (!ok) throw new Error(store.errorText.value || 'RTCM 解码已取消')
    } else await scanMixedFile(input.source, observe, valid)
    if (!valid()) throw new Error('混合文件导入已取消')
    if (input.summary) mixedSummary.value = { ...input.summary }
    mixedClock.value = timeline.finalize(options.sampleInterval)
  }

  return {
    timeline,
    read,
    showPage,
    seek: (index: number) => {
      void showPage(index).catch(options.onError)
    },
  }
}

function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Keep the original input and replay it on demand. Never split to disk when opening a file. */
export async function exportMixed(kind: MixedProtocol | 'rinex') {
  const current = mixedFile.value
  if (!current?.summary || !mixedReady.value || mixedExporting.value) return
  const valid = () => mixedFile.value === current
  const name = current.name.replace(/\.[^.]+$/, '') || 'capture'
  mixedExporting.value = true
  try {
    if (kind === 'rinex') {
      if (!hasObservations(current.summary)) throw new Error('没有可用的 RTCM 观测报文')
      const store = useGnssRaw()
      if (!store.usesMixedInput(current) && !(await store.loadMixed(current, () => {})))
        throw new Error(store.errorText.value)
      if (!valid()) return
      const files = await store.convertToRnx()
      if (!valid()) return
      if (!files.length) throw new Error('没有生成有效的 RINEX 文件')
      for (const file of files)
        download(
          file.name,
          new Blob([file.data as Uint8Array<ArrayBuffer>], { type: 'text/plain' }),
        )
      return
    }
    const expectedBytes = kind === 'nmea' ? current.summary.nmeaBytes : current.summary.rtcmBytes
    if (!expectedBytes) throw new Error('没有可导出的有效帧')
    if (current.path && window.electronAPI?.saveMixedFile) {
      nativeExport = current
      try {
        const result = await window.electronAPI.saveMixedFile({
          file: current.path,
          kind,
          size: current.source.size,
          lastModified: current.source.lastModified,
          expectedBytes,
        })
        if (result?.bytes !== undefined && expectedBytes !== result.bytes)
          throw new Error('导出长度与原始记录不一致')
      } finally {
        if (nativeExport === current) nativeExport = undefined
      }
      return
    }
    const chunks: Blob[] = []
    let length = 0
    await scanMixedFile(
      current.source,
      (frames) => {
        const part = protocolBlock(frames, kind)
        if (!part.length) return
        length += part.length
        chunks.push(new Blob([part]))
      },
      valid,
    )
    if (!valid()) return
    if (length !== expectedBytes) throw new Error('导出长度与原始记录不一致')
    download(
      name + '.' + kind,
      new Blob(chunks, { type: kind === 'nmea' ? 'text/plain' : 'application/octet-stream' }),
    )
  } finally {
    mixedExporting.value = false
  }
}
