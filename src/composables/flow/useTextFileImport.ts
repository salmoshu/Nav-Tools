import type { TextDataParser } from '@/core/data/TextRecordParser'
import { createTextTimelineBuilder } from '@/core/file/TextEpochStore'
import type { FileReplayCheckpoint } from '@/core/file/FilePlaybackService'
import type { TextSourceReader } from '@/core/file/TextFileStreamService'
import { useConsole } from './useConsole'
import { useFlow } from './useFlow'

interface TextImportOptions {
  parser: TextDataParser
  regexPattern: string
  projectFlow: boolean
}

export async function loadTextRows(
  read: TextSourceReader,
  options: TextImportOptions & { messages: boolean },
) {
  const chart = options.projectFlow
    ? useFlow().beginFlowFile(options.parser, options.regexPattern)
    : null
  const messages = options.messages ? useConsole(true).beginMessageFile() : null
  if (!chart && !messages) return false
  await read(
    (chunk) => {
      chart?.push(chunk)
      messages?.push(chunk)
    },
    () => {},
  )
  chart?.finish()
  messages?.finish()
  return true
}

/** Build the timeline and messages in the same pass. When the chart is hidden,
 * retain only row times. A backwards seek rebuilds the visible sample prefix. */
export async function indexTextRows(
  read: TextSourceReader,
  options: TextImportOptions & {
    sampleIntervalMs: number
    checkpoints?: readonly FileReplayCheckpoint[]
    progress: (percent: number) => void
  },
) {
  const messages = useConsole(true)
  const flow = useFlow()
  const builder = createTextTimelineBuilder(
    {
      parser: options.parser,
      regexPattern: options.regexPattern,
      isCsv: options.parser === 'csv',
      sampleIntervalMs: options.sampleIntervalMs,
      checkpoints: options.checkpoints,
      keepRecords: options.projectFlow,
    },
    messages.appendFileReplayLine,
  )
  await read(builder.push, options.progress)
  const { store, records } = builder.finish()
  messages.skippedLines.value += builder.dropped
  let cursor = 0
  if (options.projectFlow) flow.flowData.value.isBatchData = true
  function applyEpoch(index: number) {
    if (!options.projectFlow) return
    if (cursor && records[cursor - 1].epochIndex > index) {
      flow.clearRawData()
      flow.flowData.value.isBatchData = true
      cursor = 0
    }
    while (cursor < records.length && records[cursor].epochIndex <= index) {
      const { epochIndex, record } = records[cursor++]
      flow.appendRecord({ ...record, time: store.getElapsedTime(epochIndex) / 1000 })
    }
  }
  return { store, applyEpoch }
}
