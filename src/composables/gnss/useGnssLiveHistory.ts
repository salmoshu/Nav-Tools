import { RetainedText } from '@/core/data/RetainedText'
import { nmeaClockMs, MS_PER_DAY } from '@/core/gnss/NmeaFix'
import { NumericEpochStore } from '@/core/gnss/NumericEpochStore'
import { RtkSolutionParser } from '@/core/gnsslib/RtkSolution'
import { validateNmeaChecksum } from '@/core/data/NmeaStreamParser'
import type { ConsoleState } from '@/composables/flow/useConsole'
import type { FileTimeline } from '@/composables/useFileTimeline'
import type { useNmea } from './useNmea'

type GnssParser = 'nmea' | 'rtklib-pos'

interface LiveHistoryOptions {
  data: ReturnType<typeof useNmea>
  messages: ConsoleState
  timeline: FileTimeline
  generation(): number
  maxTextLength?: number
  maxMessageRows?: number
  yieldToUi?: () => Promise<void>
}

/** Keep full numeric histories and a bounded tail of complete text messages. */
export function createGnssLiveHistory(options: LiveHistoryOptions) {
  const { data, messages, timeline } = options
  const yieldToUi =
    options.yieldToUi ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 0)))
  let sourceKey = ''
  let parser: GnssParser = 'nmea'
  let captureTextMessages = true
  let generation = -1
  let receiving = false
  let revision = 0
  const retained = new RetainedText(options.maxTextLength, options.maxMessageRows)
  let stopping: Promise<boolean> | undefined

  function resetText(): void {
    retained.clear()
  }

  function observeClear(): void {
    const current = options.generation()
    if (current === generation) return
    resetText()
    generation = current
  }

  function matches(key: string): boolean {
    return sourceKey === key
  }

  function discard(): void {
    data.attitude.setLive(false)
    revision++
    receiving = false
    stopping = undefined
    sourceKey = ''
    resetText()
  }

  function start(key: string, nextParser: GnssParser, indexTextMessages = true): void {
    const fresh = sourceKey !== key || generation !== options.generation()
    revision++
    stopping = undefined
    receiving = true
    sourceKey = key
    parser = nextParser
    captureTextMessages = indexTextMessages
    timeline.clearTimeline()
    if (fresh) {
      resetText()
      data.clearData()
      generation = options.generation()
    } else if (data.statusEpochHistory.value.length) {
      // A historical cursor must not remain the current live position after reconnecting.
      data.applyTimelineEpoch(data.statusEpochHistory.value.length - 1)
    }
    data.clearBuffer(fresh)
    data.attitude.setLive(true)
    messages.clearMessages()
  }

  function append(text: string): void {
    if (!receiving || !captureTextMessages || !text) return
    observeClear()
    const history = data.statusEpochHistory.value
    retained.append(text, history.length ? history.getTimestamp(history.length - 1) : 0)
    if (retained.truncated) messages.historyTruncated.value = true
  }

  function stop(): Promise<boolean> {
    if (stopping) return stopping
    if (!receiving) return Promise.resolve(false)
    observeClear()
    append('\n')
    receiving = false
    const token = ++revision
    const runGeneration = generation
    if (parser === 'rtklib-pos') data.processRtkLibPosData('\n')
    else data.processRawData('\n')
    data.attitude.setLive(false)
    if (!data.statusEpochHistory.value.length) return Promise.resolve(false)

    const { chunks: source, length: total, headers, truncated, anchor } = retained.snapshot()
    const valid = () => token === revision && runGeneration === options.generation()
    const indexMessages = async (): Promise<boolean> => {
      timeline.beginIndexing()
      messages.clearMessages()
      messages.beginFileReplayMessages()
      const clock = new NumericEpochStore(['ROW'])
      const positionParser = new RtkSolutionParser()
      for (const header of headers) positionParser.addLine(header)
      messages.historyTruncated.value = truncated
      const startTimestamp = data.statusEpochHistory.value.getTimestamp(0)
      let lastElapsed = truncated ? Math.max(0, anchor - startTimestamp) : 0
      messages.setFileReplayElapsedResolver((line) => {
        const nmea = line.match(/^\s*\$..(?:GGA|RMC|GST|ZDA),(\d{6}(?:\.\d+)?),/)
        const position = nmea ? null : (positionParser.addLine(line) ?? positionParser.lastGap)
        const clockText = nmea?.[1]
        const validClock = nmeaClockMs(clockText) !== null && validateNmeaChecksum(line.trim())
        const time = validClock ? clockText : position?.time
        if (time) {
          const index = clock.append(time, { ROW: 0 }, { replaceLast: true })
          const first = clock.getTimestamp(0)
          const near = anchor || startTimestamp
          const dateOffset =
            first < MS_PER_DAY ? Math.round((near - first) / MS_PER_DAY) * MS_PER_DAY : 0
          lastElapsed = Math.max(
            lastElapsed,
            first + dateOffset - startTimestamp + clock.getElapsedTime(index),
          )
        }
        return lastElapsed
      })
      let processed = 0
      let pendingBytes = 0
      for (const chunk of source) {
        if (!valid()) return false
        messages.addFileReplayData(chunk)
        processed += chunk.length
        pendingBytes += chunk.length
        timeline.updateIndexingProgress((processed / total) * 100)
        if (pendingBytes >= 512 * 1024) {
          pendingBytes = 0
          await yieldToUi()
        }
      }
      if (!valid()) return false
      messages.endFileReplayMessages()
      return true
    }
    const freeze = async (): Promise<boolean> => {
      // RTCM3 already has its own raw monitor. Its SPP output drives the
      // position timeline but must never replace the original message rows.
      if (captureTextMessages && !(await indexMessages())) return false
      if (!valid()) return false
      data.rebuildMapTrackFromPositionHistory()
      data.rebuildDeviationFromPositionHistory()
      return timeline.attachTimeline(data.statusEpochHistory.value, {
        mode: 'loaded',
        speed: 1,
        applyEpoch: data.applyTimelineEpoch,
      })
    }
    const task = freeze().catch((error) => {
      if (valid()) timeline.clearTimeline()
      throw error
    })
    stopping = task
    void task
      .finally(() => {
        if (stopping === task) stopping = undefined
      })
      .catch(() => undefined)
    return task
  }

  return {
    start,
    append,
    stop,
    matches,
    discard,
    get receiving() {
      return receiving
    },
  }
}
