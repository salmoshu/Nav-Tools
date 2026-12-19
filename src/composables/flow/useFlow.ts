import { computed, ref } from 'vue'
import { TextLines, fileRows } from '@/core/data/TextLines'
import {
  DEFAULT_KEY_VALUE_REGEX,
  csvHeaderKeys,
  isCsvHeaderRow,
  parseCsvRecordWithKeys,
  parseTextRecord,
  splitCsvLine,
  type ParsedTextRecord,
  type TextDataParser,
} from '@/core/data/TextRecordParser'

type FlowDataType = {
  plotTime?: number[]
  timestamp?: number[]
  startTime?: number
  isBatchData?: boolean
  rawString?: string
  rawDataKeys?: string[]
  [key: string]: any[] | number | string | boolean | undefined
}

// 主数据存储对象，只包含时间相关的已知选项
const flowData = ref<FlowDataType>({
  plotTime: [],
  timestamp: [],
  startTime: 0,
  isBatchData: false,
  rawString: '',
  rawDataKeys: [],
})

// 如果开启滑窗，则显示100条数据
const enableWindow = ref(false)
const WINDOW_ROWS = 100
const LIVE_ROWS = 10_000
const MAX_LIVE_FIELDS = 256
const lines = new TextLines()
let streamParser: TextDataParser | undefined
let streamRegex = ''
let csvKeys: string[] | undefined
let headerPending = true
const droppedLines = ref(0)
const evictedRows = ref(0)

const plotData = computed<FlowDataType>(() => {
  if (!enableWindow.value || !flowData.value.isBatchData) return flowData.value
  return Object.fromEntries(
    Object.entries(flowData.value).map(([key, value]) => [
      key,
      Array.isArray(value) && key !== 'rawDataKeys' ? value.slice(-WINDOW_ROWS) : value,
    ]),
  )
})

function trimLiveRows() {
  const rows = flowData.value
  if (rows.isBatchData) return
  const excess = rows.plotTime!.length - (enableWindow.value ? WINDOW_ROWS : LIVE_ROWS)
  if (excess <= 0) return
  // Replace columns once per input batch, avoiding per-element reactive shifts.
  for (const key of ['plotTime', 'timestamp', ...rows.rawDataKeys!]) {
    const column = rows[key]
    if (Array.isArray(column)) rows[key] = column.slice(excess)
  }
  evictedRows.value += excess
}

function toggleSlideWindow() {
  enableWindow.value = !enableWindow.value
  trimLiveRows()
}

function clearRawData() {
  lines.reset()
  streamParser = undefined
  csvKeys = undefined
  headerPending = true
  droppedLines.value = 0
  evictedRows.value = 0
  enableWindow.value = false
  flowData.value = {
    plotTime: [],
    timestamp: [],
    startTime: 0,
    isBatchData: false,
    rawString: '',
    rawDataKeys: [],
  }
}

function appendRecord(record: ParsedTextRecord, live = false) {
  const rows = flowData.value
  const count = rows.timestamp!.length
  const keys = Object.keys(record).filter((key) => key !== 'time' && !(key in rows))
  if (live && rows.rawDataKeys!.length + keys.length > MAX_LIVE_FIELDS) {
    droppedLines.value++
    return
  }
  for (const key of keys) {
    rows[key] = Array(count).fill(null)
    rows.rawDataKeys!.push(key)
  }
  const timed = typeof record.time === 'number' && Number.isFinite(record.time)
  const previous = rows.timestamp!.at(-1)
  const now = timed ? Number(record.time) : live ? Date.now() / 1000 : (previous ?? -1) + 1
  if (!count) rows.startTime = now
  if (live && !timed && previous !== undefined && now - previous > 1) {
    rows.plotTime!.push(now - rows.startTime! - 0.5)
    rows.timestamp!.push(now - 0.5)
    for (const key of rows.rawDataKeys!) (rows[key] as unknown[]).push(null)
  }
  rows.plotTime!.push(now - rows.startTime!)
  rows.timestamp!.push(now)
  for (const key of rows.rawDataKeys!)
    (rows[key] as unknown[]).push(Object.hasOwn(record, key) ? record[key] : null)
}

function consume(line: string, parser: TextDataParser, pattern: string, live: boolean) {
  const cleaned = live
    ? line.trim()
    : line
        .replace(/^(\d{2}:\d{2}:\d{2}\.\d+)?\s*(\[MSG ⬅️\]:\s+|\[STR ➡️\]:\s+|\[HEX ➡️\]:\s+)?/, '')
        .trim()
  if (!cleaned) return
  if (parser === 'csv' && headerPending) {
    headerPending = false
    const cells = splitCsvLine(cleaned)
    if (isCsvHeaderRow(cells)) {
      csvKeys = csvHeaderKeys(cells)
      return
    }
  }
  const parsed =
    parser === 'csv' && csvKeys
      ? parseCsvRecordWithKeys(cleaned, csvKeys)
      : parseTextRecord(cleaned, parser, pattern)
  if (parsed.valid && parsed.record) appendRecord(parsed.record, live)
  else droppedLines.value++
}

function beginFlowFile(parser: TextDataParser = 'json', regexPattern = DEFAULT_KEY_VALUE_REGEX) {
  clearRawData()
  flowData.value.isBatchData = true
  return fileRows(
    (line) => consume(line, parser, regexPattern, false),
    (count) => (droppedLines.value += count),
  )
}

function initRawData(
  data: string,
  parser: TextDataParser = 'json',
  regexPattern = DEFAULT_KEY_VALUE_REGEX,
) {
  const file = beginFlowFile(parser, regexPattern)
  file.push(data)
  file.finish()
}

function addRawData(
  data: string,
  parser: TextDataParser = 'json',
  regexPattern = DEFAULT_KEY_VALUE_REGEX,
) {
  if (
    flowData.value.isBatchData ||
    (streamParser && (streamParser !== parser || regexPattern !== streamRegex))
  )
    clearRawData()
  if (!streamParser) enableWindow.value = true
  streamParser = parser
  streamRegex = regexPattern
  const dropped = lines.dropped
  lines.push(data, (line) => consume(line, parser, regexPattern, true))
  droppedLines.value += lines.dropped - dropped
  flowData.value.rawString = lines.pending
  trimLiveRows()
}

function finishRawData() {
  const parser = streamParser
  if (!parser) return
  lines.finish((line) => consume(line, parser, streamRegex, true))
  flowData.value.rawString = ''
  trimLiveRows()
  streamParser = undefined
  headerPending = true
  csvKeys = undefined
}

export function useFlow() {
  const saveData = () => {
    // 获取第一个数据字段的长度作为基准
    const firstField = Object.keys(flowData.value).find(
      (key) =>
        key !== 'plotTime' &&
        key !== 'timestamp' &&
        key !== 'startTime' &&
        key !== 'isBatchData' &&
        key !== 'rawString' &&
        key !== 'rawDataKeys' &&
        Array.isArray(flowData.value[key]),
    )

    const dataLength = firstField ? (flowData.value[firstField] as any[]).length : 0

    // 创建符合要求的格式数据
    const formattedData = Array.from({ length: dataLength }).map((_, index) => {
      const item: { [key: string]: any } = {
        time: flowData.value.timestamp![index], // 使用已有的时间戳
      }

      // 添加所有非元数据字段
      Object.keys(flowData.value).forEach((key) => {
        if (
          key !== 'plotTime' &&
          key !== 'timestamp' &&
          key !== 'startTime' &&
          key !== 'isBatchData' &&
          key !== 'rawString' &&
          key !== 'rawDataKeys' &&
          Array.isArray(flowData.value[key])
        ) {
          item[key] = flowData.value[key]![index]
        }
      })

      return item
    })

    // 生成每行一个JSON对象的文件内容
    const fileContent = formattedData.map((item) => JSON.stringify(item)).join('\n')

    // 创建Blob并下载文件
    const blob = new Blob([fileContent], { type: 'text/csv;charset=utf-8;' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    const now = new Date()
    // 格式化为：YYYY-MM-DDTHH-mm-ssZ，不含毫秒
    const currentTime =
      now.getUTCFullYear() +
      '-' +
      String(now.getUTCMonth() + 1).padStart(2, '0') +
      '-' +
      String(now.getUTCDate()).padStart(2, '0') +
      'T' +
      String(now.getUTCHours()).padStart(2, '0') +
      '-' +
      String(now.getUTCMinutes()).padStart(2, '0') +
      '-' +
      String(now.getUTCSeconds()).padStart(2, '0') +
      'Z'
    a.download = `Nav-Tools_${currentTime}.txt`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return {
    flowData,
    plotData,
    enableWindow,
    toggleSlideWindow,
    addRawData,
    finishRawData,
    droppedLines,
    evictedRows,
    initRawData,
    beginFlowFile,
    appendRecord,
    clearRawData,
    saveData,
  }
}
