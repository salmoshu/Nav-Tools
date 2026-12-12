import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('file timeline presentation', () => {
  const timeline = readFileSync('src/components/FileTimelineControl.vue', 'utf8')
  const metric = readFileSync('src/components/windows/gnss/GnssMetricTimeSeries.vue', 'utf8')
  const satellites = readFileSync('src/components/windows/gnss/SatelliteCountChart.vue', 'utf8')
  const messages = readFileSync('src/components/windows/common/RawMessages.vue', 'utf8')

  it('renders a polished slider with a visible played portion', () => {
    expect(timeline).toContain("'--timeline-progress': `${progress}%`")
    expect(timeline).toContain('.timeline-slider::-webkit-slider-runnable-track')
    expect(timeline).toContain('.timeline-slider::-webkit-slider-thumb')
    expect(timeline).toContain('.timeline-slider::-moz-range-progress')
  })

  it('draws the full deviation metric viewport independently of the playback cursor', () => {
    expect(metric).toContain('const end = Math.min(store.length - 1,')
    expect(metric).not.toContain('replayEnd')
    expect(metric).toContain('fileTimeline.elapsedFor(store)')
  })

  it('keeps the GNSS Signals count history aligned with the replay cursor', () => {
    expect(satellites).toContain("fileTimeline.mode.value === 'replay'")
    expect(satellites).toContain('fileTimeline.elapsedMilliseconds.value')
    expect(satellites).toContain('findNearestElapsedTime')
  })

  it('keeps file messages on mount and follows the timeline cursor', () => {
    expect(messages).toContain(
      'if (!solverSession && !fileTimeline.active.value && !fileTimeline.indexing.value)',
    )
    expect(messages).toContain('fileTimeline.elapsedMilliseconds.value')
    expect(messages).toContain('scrollToTimelineMessage()')
    expect(messages).toContain(
      'scrollerRef.value.scrollToItem(Math.max(0, targetIndex - headerOffset.value))',
    )
  })

  it('exposes a replay speed select shared with the data input dialog', () => {
    expect(timeline).toContain('class="timeline-speed"')
    expect(timeline).toContain("emit('update:speed', value)")

    // 进度条速度下拉与数据接入弹框共用 replaySpeedSelection（含 ×0 关闭时间标签回放）
    const toolbar = readFileSync('src/components/ToolBar.vue', 'utf8')
    expect(toolbar).toContain(
      'isSolverWorkspace ? solverSession.playbackSpeed.value : replaySpeedSelection',
    )
    expect(toolbar).toContain(
      'isSolverWorkspace ? replaySpeedOptions : replaySpeedSelectionOptions',
    )
    expect(toolbar).toContain('function applyTimelineSpeed(')
  })
})
