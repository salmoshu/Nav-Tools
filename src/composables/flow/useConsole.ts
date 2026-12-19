import { ref, shallowRef, computed } from 'vue'
import type { Ref } from 'vue'
import type { MixedFrame } from '@/core/data/MixedGnss'
import { fileRows, MAX_FILE_LINE, TextLines } from '@/core/data/TextLines'
import { validateNmeaChecksum } from '@/core/data/NmeaStreamParser'
import { activeDataTransport } from '@/core/device/ActiveDataTransport'
import { formatMessageContent } from '@/core/data/MessageFormat'
import { identifyCsvMessageSchema, type CsvMessageSchema } from '@/core/data/MessageViewModel'
import { useFileTimeline } from '@/composables/useFileTimeline'
import type { RtcmConsoleMessage } from '@/core/gnss/RtcmMessages'
import { DEFAULT_KEY_VALUE_REGEX, parseTextRecord } from '@/core/data/TextRecordParser'
import { RtkSolutionParser } from '@/core/gnsslib/RtkSolution'

// 消息类型定义
export interface ConsoleMessage {
  timestamp: string
  raw: string
  dataType: 'json' | 'nmea' | 'regex' | 'csv' | 'rtcm3' | 'none'
  isValid: boolean
  key: string
  sourceFormat?: 'ascii' | 'hex'
  fileElapsedMilliseconds?: number
  fileFrameIndex?: number
}

/**
 * 文件回放行的相对时间解析器：参数为行内容与序号（仅计非空行，从 0 起），
 * 返回相对文件起点的毫秒数；返回 null 时回落到内置 NMEA 时钟解析。
 */
export type FileReplayElapsedResolver = (line: string, lineIndex: number) => number | null

export function findTimelineMessageIndex(
  source: readonly ConsoleMessage[],
  cutoffMilliseconds: number,
): number {
  if (source.length === 0) return -1

  let low = 0
  let high = source.length - 1
  let targetIndex = 0
  while (low <= high) {
    const middle = Math.floor((low + high) / 2)
    const elapsed = source[middle].fileElapsedMilliseconds
    if (elapsed === undefined || elapsed <= cutoffMilliseconds) {
      targetIndex = middle
      low = middle + 1
    } else {
      high = middle - 1
    }
  }
  return targetIndex
}

// 控制台状态接口
export interface ConsoleState {
  messages: Ref<ConsoleMessage[]>
  csvSchema: Ref<CsvMessageSchema | null>
  positionHeaders: Ref<string[]>
  dataFormat: Ref<ConsoleMessage['dataType']>
  regexPattern: Ref<string>
  displayFormat: Ref<'hex' | 'ascii'>
  dataFilter: Ref<boolean>
  dataTimestamp: Ref<boolean>
  dataAutoScroll: Ref<boolean>
  isPaused: Ref<boolean>
  maxMessages: number

  // 搜索
  searchQuery: Ref<string>

  // 计算属性
  filteredMessages: Ref<ConsoleMessage[]>
  totalCount: Ref<number>
  validMsgCount: Ref<number>

  // 方法
  addMessage: (rawData: string) => void
  finishMessages: () => void
  mixedMessages: Ref<boolean>
  addMixedFrame: (frame: MixedFrame, index?: number, elapsed?: number) => void
  skippedLines: Ref<number>
  historyTruncated: Ref<boolean>
  addMessages: (rawData: string) => void
  beginMessageFile: () => ReturnType<typeof fileRows>
  addRtcmMessages: (records: readonly RtcmConsoleMessage[]) => void
  beginFileReplayMessages: () => void
  addFileReplayData: (rawData: string) => void
  appendFileReplayLine: (line: string, elapsed?: number) => void
  endFileReplayMessages: () => void
  setFileReplayElapsedResolver: (resolver: FileReplayElapsedResolver | null) => void
  clearMessages: () => void
  toggleFilter: () => void
  toggleDisplayFormat: () => void
  toggleTimestamp: () => void
  toggleAutoScroll: () => void
  togglePause: () => void
  saveToFile: () => void
  exportMessages: () => void
  searchMessages: (query: string) => void
  sendMessage: (data: string, format: 'hex' | 'ascii', addNewLine: boolean) => Promise<void>
}

// 全局单例实例
let globalConsolexInstance: ConsoleState | null = null

/**
 * 虚拟滚动控制台组合式函数
 * 提供高性能的消息处理和状态管理
 * @param useGlobal 是否使用全局单例实例，默认为true
 */
export function useConsole(useGlobal: boolean = true, timeline = useFileTimeline()): ConsoleState {
  // 如果使用全局实例且已存在，则返回现有实例
  if (useGlobal && globalConsolexInstance) {
    return globalConsolexInstance
  }

  // 状态管理
  const messages = shallowRef<ConsoleMessage[]>([])
  const csvSchema = shallowRef<CsvMessageSchema | null>(null)
  const positionHeaders = shallowRef<string[]>([])
  const dataFormat = ref<ConsoleMessage['dataType']>('none')
  const regexPattern = ref(DEFAULT_KEY_VALUE_REGEX)
  const displayFormat = ref<'hex' | 'ascii'>('ascii')
  const dataFilter = ref(false)
  const dataTimestamp = ref(true)
  const dataAutoScroll = ref(true)
  const isPaused = ref(false)
  const validNmeaCount = ref(0)
  const validJsonCount = ref(0)
  const validRegexCount = ref(0)
  const validCsvCount = ref(0)
  const validRtcmCount = ref(0)
  const fileTimeline = timeline
  const hasFileReplayMessages = ref(false)
  const fileReplayBuffer = new TextLines(MAX_FILE_LINE)
  const mixedMessages = ref(false)
  const skippedLines = ref(0)
  const historyTruncated = ref(false)
  let fileReplayFirstClock: number | null = null
  let fileReplayPreviousClock: number | null = null
  let fileReplayDayOffset = 0
  let fileReplayLastElapsed = 0
  let fileReplayElapsedResolver: FileReplayElapsedResolver | null = null
  let fileReplayLineIndex = 0
  const fileReplayRtkSolutionParser = new RtkSolutionParser()
  const structured = new TextLines()
  let rawTail = ''
  let previousType = dataFormat.value
  let previousFormat = displayFormat.value
  let rawStarted = 0
  let messageKeySequence = 0
  let noneFlushTimer: ReturnType<typeof setTimeout> | null = null // none模式下无换行符时的刷新定时器
  const NONE_FLUSH_DELAY = 300 // ms，无新数据到达后刷新缓冲区

  // 搜索
  const searchQuery = ref('')

  // 配置常量
  const maxMessages = 10000

  // 计算属性
  const timelineMessages = computed(() => {
    const shouldProjectReplay =
      hasFileReplayMessages.value &&
      (fileTimeline.indexing.value ||
        (fileTimeline.active.value && fileTimeline.mode.value === 'replay'))
    if (!shouldProjectReplay) return messages.value

    if (mixedMessages.value && fileTimeline.active.value) {
      const last = fileTimeline.cursorIndex.value
      return messages.value.filter(
        (item) => item.fileFrameIndex === undefined || item.fileFrameIndex <= last,
      )
    }
    const cutoff = Math.max(0, fileTimeline.elapsedMilliseconds.value)
    return messages.value.filter(
      (message) =>
        message.fileElapsedMilliseconds === undefined || message.fileElapsedMilliseconds <= cutoff,
    )
  })

  const filteredMessages = computed(() => {
    const visibleMessages = dataFilter.value
      ? timelineMessages.value.filter(
          (msg) => (mixedMessages.value || msg.dataType === dataFormat.value) && msg.isValid,
        )
      : timelineMessages.value
    return visibleMessages.map((message) => {
      if (message.dataType === 'rtcm3') return message
      const raw = formatMessageContent(
        message.raw,
        message.sourceFormat ?? 'ascii',
        displayFormat.value,
      )
      return raw === message.raw ? message : { ...message, raw }
    })
  })
  const validMsgCount = computed(() => {
    if (!hasFileReplayMessages.value) {
      if (mixedMessages.value) return validNmeaCount.value + validRtcmCount.value
      switch (dataFormat.value) {
        case 'nmea':
          return validNmeaCount.value
        case 'json':
          return validJsonCount.value
        case 'rtcm3':
          return validRtcmCount.value
        case 'regex':
          return validRegexCount.value
        case 'csv':
          return validCsvCount.value
        default:
          return 0
      }
    }
    return timelineMessages.value.filter(
      (message) =>
        (mixedMessages.value || message.dataType === dataFormat.value) && message.isValid,
    ).length
  })

  const totalCount = computed(() => timelineMessages.value.length)

  const updateValidCount = (message: ConsoleMessage, delta: 1 | -1) => {
    if (!message.isValid) return
    if (message.dataType === 'nmea') validNmeaCount.value += delta
    if (message.dataType === 'json') validJsonCount.value += delta
    if (message.dataType === 'regex') validRegexCount.value += delta
    if (message.dataType === 'csv') validCsvCount.value += delta
    if (message.dataType === 'rtcm3') validRtcmCount.value += delta
  }

  // 批量缓冲：消息先进入 pendingMessages，定时批量提交到 messages，
  // 避免每条消息都触发一次响应式更新和虚拟滚动列表的全量重建（O(n²) 劣化）
  let pendingMessages: ConsoleMessage[] = []
  let flushTimer: ReturnType<typeof setTimeout> | null = null

  const flushPendingMessages = () => {
    flushTimer = null
    if (pendingMessages.length === 0) return
    let merged = messages.value.concat(pendingMessages)
    pendingMessages = []
    // 限制消息数量，保持内存使用
    const excess = hasFileReplayMessages.value ? 0 : merged.length - maxMessages
    if (excess > 0) {
      for (let i = 0; i < excess; i++) updateValidCount(merged[i], -1)
      merged = merged.slice(excess)
    }
    messages.value = merged
  }

  const scheduleFlush = () => {
    if (flushTimer === null) {
      flushTimer = setTimeout(flushPendingMessages, 200)
    }
  }

  const appendConsoleMessage = (message: ConsoleMessage) => {
    const sourceFormat = message.sourceFormat ?? displayFormat.value
    if (!csvSchema.value && message.dataType === 'csv' && message.isValid) {
      csvSchema.value = identifyCsvMessageSchema(
        formatMessageContent(message.raw, sourceFormat, 'ascii'),
        message.key,
      )
    }
    if (
      message.dataType === 'none' &&
      /^\s*[%+].*(?:latitude\(|x-ecef\(|e-baseline\(|(?:ref|slave)\s+pos\s*:)/i.test(message.raw)
    ) {
      positionHeaders.value = [...positionHeaders.value.slice(-7), message.raw]
    }
    pendingMessages.push({
      ...message,
      sourceFormat,
    })
    updateValidCount(message, 1)
    if (!hasFileReplayMessages.value && pendingMessages.length >= maxMessages) {
      if (flushTimer !== null) clearTimeout(flushTimer)
      flushPendingMessages()
    } else scheduleFlush()
  }

  const trimMessages = (limit: number) => {
    const excess = messages.value.length - limit
    if (excess <= 0) return
    for (const message of messages.value.slice(0, excess)) updateValidCount(message, -1)
    messages.value = messages.value.slice(excess)
  }

  const base16 = Array.from({ length: 256 }, (_, i) =>
    i.toString(16).toUpperCase().padStart(2, '0'),
  )
  const ascii = new TextDecoder('ascii')
  function addMixedFrame(frame: MixedFrame, index?: number, elapsed?: number) {
    if (isPaused.value && index === undefined) return
    mixedMessages.value = true
    const binary = frame.kind !== 'nmea' && frame.kind !== 'bad-nmea'
    const valid = frame.kind === 'nmea' || frame.kind === 'rtcm3'
    const timestamp =
      index === undefined
        ? generateTimestamp()
        : new Date(elapsed ?? frame.elapsedMs).toISOString().slice(11, 23)
    const dataType = frame.kind === 'unknown' ? 'none' : binary ? 'rtcm3' : 'nmea'
    // Keep an exact byte view for valid frames. Unknown spans are summarized, never decoded as text.
    const raw =
      frame.kind === 'unknown'
        ? '@' + frame.offset + ' · ' + frame.bytes.length + ' B'
        : binary
          ? Array.from(frame.bytes, (b) => base16[b]).join(' ')
          : ascii.decode(frame.bytes).trimEnd()
    appendConsoleMessage({
      raw,
      timestamp,
      key: generateKey(timestamp),
      dataType,
      isValid: valid,
      sourceFormat: binary && frame.kind !== 'unknown' ? 'hex' : 'ascii',
      fileElapsedMilliseconds: elapsed,
      fileFrameIndex: index,
    })
  }

  const addRtcmMessages = (records: readonly RtcmConsoleMessage[]) => {
    if (records.length === 0 || isPaused.value) return
    dataFormat.value = 'rtcm3'
    const now = new Date()
    const timestamp = `${now.toLocaleTimeString()}.${String(now.getMilliseconds()).padStart(3, '0')}`
    for (const record of records) {
      appendConsoleMessage({
        timestamp,
        raw: record.hex,
        dataType: 'rtcm3',
        sourceFormat: 'hex',
        isValid: record.valid,
        key: generateKey(timestamp),
      })
      if (pendingMessages.length >= maxMessages) {
        if (flushTimer !== null) clearTimeout(flushTimer)
        flushPendingMessages()
      }
    }
  }

  const validateNmeaMessage = (message: string) => {
    const line = message.trimEnd()
    return (
      line.indexOf('*') >= 6 && line.indexOf('*') === line.length - 3 && validateNmeaChecksum(line)
    )
  }
  // JSON消息验证
  const validateJsonMessage = (message: string): boolean => {
    try {
      JSON.parse(message)
      return true
    } catch {
      return false
    }
  }

  // 工具函数
  const generateTimestamp = (): string => {
    const now = new Date()
    return now.toLocaleTimeString() + '.' + now.getMilliseconds().toString().padStart(3, '0')
  }

  const generateKey = (timestamp: string): string => {
    messageKeySequence += 1
    return `${timestamp}_${messageKeySequence}`
  }

  const parseNmeaClock = (line: string): number | null => {
    const sentenceStart = line.indexOf('$')
    if (sentenceStart < 0) return null

    const fields = line
      .slice(sentenceStart + 1)
      .split('*', 1)[0]
      .split(',')
    const sentenceType = fields[0]?.slice(-3).toUpperCase()
    const timeFieldIndex = sentenceType === 'GLL' ? 5 : 1
    if (!['GGA', 'RMC', 'GST', 'ZDA', 'GLL'].includes(sentenceType)) return null

    const compactTime = fields[timeFieldIndex]
    const match = compactTime?.match(/^(\d{2})(\d{2})(\d{2}(?:\.\d+)?)$/)
    if (!match) return null

    const hours = Number(match[1])
    const minutes = Number(match[2])
    const seconds = Number(match[3])
    if (hours > 23 || minutes > 59 || seconds >= 60) return null
    return ((hours * 60 + minutes) * 60 + seconds) * 1000
  }

  const resolveFileElapsedMilliseconds = (line: string): number => {
    const mb = fileReplayRtkSolutionParser.lastMovingBase
    const clock = mb ? mb.week * 604800000 + Math.round(mb.tow * 1000) : parseNmeaClock(line)
    if (clock === null) return fileReplayLastElapsed

    if (fileReplayPreviousClock !== null && clock < fileReplayPreviousClock - 12 * 60 * 60 * 1000) {
      fileReplayDayOffset += 24 * 60 * 60 * 1000
    }
    fileReplayPreviousClock = clock

    const absoluteClock = fileReplayDayOffset + clock
    if (fileReplayFirstClock === null) fileReplayFirstClock = absoluteClock
    fileReplayLastElapsed = Math.max(fileReplayLastElapsed, absoluteClock - fileReplayFirstClock, 0)
    return fileReplayLastElapsed
  }

  const appendFileReplayLine = (line: string, elapsed?: number) => {
    if (line.trim() === '') return
    const timestamp = generateTimestamp()
    let dataType: ConsoleMessage['dataType'] = 'none'
    let isValid = false
    const nmeaStart = line.indexOf('$')
    const trimmedLine = line.trim()
    const lineIndex = fileReplayLineIndex
    fileReplayLineIndex += 1
    // 同一个有状态解析器持续接收表头和数据行，支持 LLH/XYZ/ENU 等 POS 布局。
    const rtkSolution =
      fileReplayRtkSolutionParser.addLine(line) ?? fileReplayRtkSolutionParser.lastGap

    if (dataFormat.value === 'regex') {
      dataType = 'regex'
      isValid = parseTextRecord(line, 'regex', regexPattern.value).valid
    } else if (dataFormat.value === 'csv') {
      dataType = 'csv'
      isValid = parseTextRecord(line, 'csv').valid
    } else if (nmeaStart >= 0) {
      dataType = 'nmea'
      isValid = validateNmeaMessage(line.slice(nmeaStart).trim())
    } else if (
      (dataFormat.value === 'json' || trimmedLine.startsWith('{')) &&
      trimmedLine.endsWith('}')
    ) {
      dataType = 'json'
      isValid = validateJsonMessage(trimmedLine)
    } else if (rtkSolution) {
      // POS 在控制台使用 none 数据类型；有效历元应与 Raw 模式的主体颜色一致。
      isValid = true
    }

    appendConsoleMessage({
      timestamp: dataType === 'nmea' ? timestamp : timestamp + ' [MSG ⬅️]',
      raw: line,
      dataType,
      isValid,
      key: generateKey(timestamp),
      fileElapsedMilliseconds:
        elapsed ??
        fileReplayElapsedResolver?.(line, lineIndex) ??
        resolveFileElapsedMilliseconds(line),
    })
  }

  function appendLine(
    raw: string,
    type: ConsoleMessage['dataType'],
    sourceFormat: 'hex' | 'ascii',
  ) {
    if (!raw || (type !== 'none' && !raw.trim())) return
    const timestamp = generateTimestamp()
    const isValid =
      type === 'nmea'
        ? validateNmeaMessage(raw)
        : type === 'json'
          ? validateJsonMessage(raw)
          : type === 'regex' || type === 'csv'
            ? parseTextRecord(raw, type, regexPattern.value).valid
            : false
    appendConsoleMessage({
      timestamp: type === 'nmea' ? timestamp : timestamp + ' [MSG ⬅️]',
      raw,
      dataType: type,
      isValid,
      sourceFormat,
      key: generateKey(timestamp),
    })
  }

  function flushRaw() {
    if (noneFlushTimer !== null) clearTimeout(noneFlushTimer)
    noneFlushTimer = null
    if (rawTail) appendLine(rawTail, 'none', previousFormat)
    rawTail = ''
  }

  function finishMessages() {
    flushRaw()
    structured.finish((line) => appendLine(line, previousType, previousFormat))
    if (flushTimer !== null) clearTimeout(flushTimer)
    flushPendingMessages()
  }

  function addMessage(input: string) {
    if (isPaused.value || !input) return
    if (previousType !== dataFormat.value || previousFormat !== displayFormat.value)
      finishMessages()
    previousType = dataFormat.value
    previousFormat = displayFormat.value
    if (previousType !== 'none' && previousFormat !== 'hex') {
      const dropped = structured.dropped
      structured.push(input, (line) => appendLine(line, previousType, previousFormat))
      skippedLines.value += structured.dropped - dropped
      return
    }
    // HEX has no delimiters. Its timer must not be postponed by the next packet.
    const hex = previousFormat === 'hex'
    const block = hex ? 4096 : 16384
    const parts = input.split(/[\r\n]/)
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]
      if (!rawTail) rawStarted = Date.now()
      let cursor = 0
      while (cursor < part.length) {
        const take = Math.min(block - rawTail.length, part.length - cursor)
        rawTail += part.slice(cursor, cursor + take)
        cursor += take
        if (rawTail.length === block) flushRaw()
      }
      if (i < parts.length - 1) flushRaw()
    }
    if (!rawTail) return
    if (noneFlushTimer !== null) {
      if (hex) return
      clearTimeout(noneFlushTimer)
    }
    const delay = hex
      ? 50
      : Math.max(0, Math.min(NONE_FLUSH_DELAY, 1000 - (Date.now() - rawStarted)))
    noneFlushTimer = setTimeout(flushRaw, delay)
  }

  // 批量导入文件数据
  const beginMessageFile = () => {
    clearMessages()
    const baseTime = new Date()
    const baseTimestamp =
      baseTime.toLocaleTimeString() + '.' + baseTime.getMilliseconds().toString().padStart(3, '0')
    let i = 0
    return fileRows(
      (line) => {
        const row = i++
        let cleanedLine = ''

        // 合并时间戳和消息前缀的正则表达式
        const combined_reg =
          /^(\d{2}:\d{2}:\d{2}\.\d+)?\s*(\[MSG ⬅️\]:\s+|\[STR ➡️\]:\s+|\[HEX ➡️\]:\s+)?/
        const matchResult = line.match(combined_reg)

        // 提取文件中记录的时间和消息前缀，如果没有则使用当前时间
        let messageTimestamp
        if (matchResult && matchResult[1]) {
          // 使用文件中记录的时间 + 前缀
          messageTimestamp =
            matchResult[1] + ' ' + (matchResult[2] ? matchResult[2].trim().slice(0, -1) : '')
        } else {
          // 使用唯一的时间戳
          messageTimestamp =
            baseTimestamp +
            '.' +
            (baseTime.getMilliseconds() + row).toString().padStart(3, '0') +
            ' ' +
            (matchResult && matchResult[2] ? matchResult[2].trim().slice(0, -1) : '')
        }

        // 一次性移除时间戳和消息前缀
        cleanedLine = line.replace(combined_reg, '').trim()

        if (cleanedLine.trim() !== '') {
          // 检测是否为JSON格式
          let isValid = false
          let dataType: 'json' | 'nmea' | 'regex' | 'csv' = 'json'

          // 自动检测数据类型
          if (dataFormat.value === 'regex') {
            dataType = 'regex'
            isValid = parseTextRecord(cleanedLine, 'regex', regexPattern.value).valid
          } else if (dataFormat.value === 'csv') {
            dataType = 'csv'
            isValid = parseTextRecord(cleanedLine, 'csv').valid
          } else if (cleanedLine.startsWith('$')) {
            dataType = 'nmea'
            isValid = validateNmeaMessage(cleanedLine)
          } else if (cleanedLine.startsWith('{') && cleanedLine.endsWith('}')) {
            dataType = 'json'
            isValid = validateJsonMessage(cleanedLine)
          } else {
            // 无法识别的格式，默认按JSON处理
            dataType = 'json'
            isValid = false
          }

          const message: ConsoleMessage = {
            timestamp: messageTimestamp,
            raw: cleanedLine,
            dataType,
            isValid,
            key: generateKey(messageTimestamp),
          }

          appendConsoleMessage(message)
        }
      },
      (count) => (skippedLines.value += count),
    )
  }

  const addMessages = (rawData: string) => {
    const file = beginMessageFile()
    file.push(rawData)
    file.finish()
  }

  const beginFileReplayMessages = () => {
    hasFileReplayMessages.value = true
    fileReplayBuffer.reset()
    fileReplayFirstClock = null
    fileReplayPreviousClock = null
    fileReplayDayOffset = 0
    fileReplayLastElapsed = 0
    fileReplayLineIndex = 0
    fileReplayRtkSolutionParser.reset()
  }

  const setFileReplayElapsedResolver = (resolver: FileReplayElapsedResolver | null) => {
    fileReplayElapsedResolver = resolver
    fileReplayLineIndex = 0
  }

  const addFileReplayData = (rawData: string) => {
    const prev = fileReplayBuffer.dropped
    fileReplayBuffer.push(rawData, appendFileReplayLine)
    skippedLines.value += fileReplayBuffer.dropped - prev
  }

  const endFileReplayMessages = () => {
    fileReplayBuffer.finish(appendFileReplayLine)
    if (flushTimer !== null) clearTimeout(flushTimer)
    flushPendingMessages()
  }

  const clearMessages = () => {
    if (flushTimer !== null) {
      clearTimeout(flushTimer)
      flushTimer = null
    }
    if (noneFlushTimer !== null) {
      clearTimeout(noneFlushTimer)
      noneFlushTimer = null
    }
    pendingMessages = []
    messages.value = []
    csvSchema.value = null
    positionHeaders.value = []
    validNmeaCount.value = 0
    validJsonCount.value = 0
    validRegexCount.value = 0
    validCsvCount.value = 0
    validRtcmCount.value = 0
    mixedMessages.value = false
    rawTail = ''
    structured.reset()
    skippedLines.value = 0
    historyTruncated.value = false
    hasFileReplayMessages.value = false
    fileReplayBuffer.reset()
    fileReplayFirstClock = null
    fileReplayPreviousClock = null
    fileReplayDayOffset = 0
    fileReplayLastElapsed = 0
    fileReplayElapsedResolver = null
    fileReplayLineIndex = 0
    fileReplayRtkSolutionParser.reset()
  }

  const toggleFilter = () => {
    dataFilter.value = !dataFilter.value
  }

  const toggleDisplayFormat = () => {
    finishMessages()
    displayFormat.value = displayFormat.value === 'ascii' ? 'hex' : 'ascii'
    if (useGlobal)
      window.ipcRenderer?.send(
        'serial-data-format',
        displayFormat.value,
        activeDataTransport.connectionId,
      )
  }

  const toggleTimestamp = () => {
    dataTimestamp.value = !dataTimestamp.value
  }

  const toggleAutoScroll = () => {
    dataAutoScroll.value = !dataAutoScroll.value
  }

  const togglePause = () => {
    isPaused.value = !isPaused.value
  }

  const saveToFile = () => {
    if (messages.value.length === 0) {
      console.warn('没有可保存的数据')
      return
    }

    try {
      const content = messages.value
        .map((msg) => (dataTimestamp.value ? `${msg.timestamp}: ${msg.raw}` : msg.raw))
        .join('\n')

      const blob = new Blob([content], { type: 'text/plain;charset=utf-8;' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `Nav-Tools_${new Date().toISOString().replace(/[:.]/g, '-')}.log`
      a.click()
      URL.revokeObjectURL(url)
    } catch (error) {
      console.error('保存文件失败:', error)
    }
  }

  // 导出消息（用于外部使用）
  const exportMessages = (format: 'json' | 'text' = 'text'): string => {
    switch (format) {
      case 'json':
        return JSON.stringify(messages.value, null, 2)
      case 'text':
      default:
        return messages.value
          .map((msg) => (dataTimestamp.value ? `${msg.timestamp}: ${msg.raw}` : msg.raw))
          .join('\n')
    }
  }

  // 搜索功能
  const searchMessages = (query: string): ConsoleMessage[] => {
    if (!query || query.trim().length === 0) {
      return []
    }

    const lowerQuery = query.toLowerCase()
    return messages.value.filter(
      (msg) =>
        msg.raw.toLowerCase().includes(lowerQuery) ||
        msg.timestamp.toLowerCase().includes(lowerQuery),
    )
  }

  // Only report a transmission after the native write (including serial drain) succeeds.
  const sendMessage = async (data: string, format: 'hex' | 'ascii', addNewLine = false) => {
    if (!window.ipcRenderer) throw new Error('IPC 通信不可用')
    const payload = format === 'hex' ? data.replace(/\s/g, '') : data + (addNewLine ? '\r\n' : '')
    if (format === 'hex' && !/^(?:[0-9a-f]{2})+$/i.test(payload))
      throw new Error('无效的十六进制数据')
    const request = activeDataTransport.message(payload, format)
    await window.ipcRenderer.invoke('send-data-chunk', request)
    if (activeDataTransport.connectionId !== request.connectionId) return
    const timestamp = generateTimestamp()
    appendConsoleMessage({
      timestamp: timestamp + ' [' + (format === 'ascii' ? 'STR' : 'HEX') + ' ➡️]',
      raw: data,
      dataType: 'none',
      isValid: false,
      key: generateKey(timestamp),
      sourceFormat: format,
    })
    trimMessages(maxMessages)
  }

  const instance: ConsoleState = {
    messages,
    csvSchema,
    positionHeaders,
    dataFormat,
    regexPattern,
    displayFormat,
    dataFilter,
    dataTimestamp,
    dataAutoScroll,
    isPaused,
    maxMessages,

    // 搜索
    searchQuery,

    filteredMessages,
    totalCount,
    validMsgCount,

    addMessage,
    finishMessages,
    mixedMessages,
    addMixedFrame,
    skippedLines,
    historyTruncated,
    addMessages,
    beginMessageFile,
    addRtcmMessages,
    beginFileReplayMessages,
    addFileReplayData,
    appendFileReplayLine,
    endFileReplayMessages,
    setFileReplayElapsedResolver,
    clearMessages,
    toggleFilter,
    toggleDisplayFormat,
    toggleTimestamp,
    toggleAutoScroll,
    togglePause,
    saveToFile,
    exportMessages,
    searchMessages,
    sendMessage,
  }

  // 如果是全局实例，则保存到全局变量
  if (useGlobal) {
    globalConsolexInstance = instance
  }

  return instance
}
