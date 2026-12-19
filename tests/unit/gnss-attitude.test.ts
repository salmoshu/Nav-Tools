import { createPinia, setActivePinia } from 'pinia'
import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  gridAntennaPoint,
  baseToRoverArrow,
  useAntennaTrack,
  useOverlayTrack,
} from '@/components/windows/gnss/movingBaseTrack'
import type { AntennaRole } from '@/composables/gnss/useGnssAttitude'
import { findPositionEpoch } from '@/core/gnss/EpochSelection'
import { useNmea } from '@/composables/gnss/useNmea'
import { createFileTimeline } from '@/composables/useFileTimeline'
import { createGnssSolverSession } from '@/composables/useGnssSolverSession'
import { mbExample, mbRow } from '../fixtures/moving-base'
import { RtkPostSolutionParser } from '@/core/gnsslib/RtkPost'
import { useGnssStore } from '@/stores/gnss'

describe('Moving Base epoch history', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    useNmea().clearData()
  })
  it('keeps each antenna and independent validity on the receiver timeline', () => {
    const data = useNmea()
    for (let i = 0; i < mbExample.length; i += 47)
      data.processRtkLibPosData(mbExample.slice(i, i + 47))
    const timeline = createFileTimeline()
    timeline.attachTimeline(data.statusEpochHistory.value, {
      mode: 'loaded',
      applyEpoch: data.applyTimelineEpoch,
    })
    const current = data.attitude.current(timeline)
    const h = data.attitude.history.value
    expect(h.length).toBe(4)
    expect(data.attitude.validCount.value).toBe(2)
    expect(h.getValue('HEADING', 1)).toBeCloseTo(360.1, 7)
    expect(h.getValue('RX', 0)).toBe(-2181978.396924)
    expect(h.getValue('BASE_E', 0)).toBeCloseTo(-0.731671, 5)
    expect(h.getValue('BASE_N', 0)).toBeCloseTo(-0.949325, 5)
    expect(h.extractSeries('HEADING', 0, 3, 100).segments).toEqual([0, 2])
    timeline.seekElapsedTime(0)
    expect(current.value?.rover?.latitude).toBeCloseTo(39.98075293, 7)
    expect(current.value?.base?.latitude).toBeCloseTo(39.98074438, 7)
    expect(current.value).not.toHaveProperty('midpoint')
    expect(h.fields.some((field) => field.startsWith('MID_'))).toBe(false)
    timeline.seekElapsedTime(500)
    expect(current.value?.heading).toBeCloseTo(0.1, 6)
    expect(current.value?.pitch).toBeNull()
    timeline.seekElapsedTime(1000)
    expect(current.value).toMatchObject({
      heading: null,
      quality: 5,
      pitch: null,
      base: null,
      satellites: 31,
    })
    expect(current.value?.rover).toBeTruthy()
    data.clearData()
    expect(current.value).toBeNull()
    expect(data.attitude.source.value).toBeNull()
  })

  it('projects Base in the Rover frame, including a break at Q5', () => {
    const data = useNmea()
    data.processRtkLibPosData(mbExample)
    const role = ref<AntennaRole>('rover')
    const grid = useAntennaTrack(data.attitude, role, 'grid')
    const map = useAntennaTrack(data.attitude, role, 'map')
    expect(grid.value).toBeNull()
    const original = data.deviationPoints.value.slice()
    role.value = 'base'
    const point = grid.value!.points[0]
    expect(point[0]).toBeCloseTo(-0.731671, 5)
    expect(point[1]).toBeCloseTo(-0.949325, 5)
    expect(map.value!.points[0][1]).toBeCloseTo(39.98074438, 7)
    for (const { value } of [grid, map]) {
      const { history, fields, points, breaks } = value!
      expect(points.map((p) => p[2])).toEqual([4, 4, 5])
      expect([...breaks]).toEqual([2])
      expect(findPositionEpoch(history, fields, points[0][0], points[0][1], 1500)).toBe(3)
    }
    role.value = 'rover'
    expect(grid.value).toBeNull()
    expect(map.value).toBeNull()
    expect(data.deviationPoints.value).toEqual(original)
  })

  it('replaces all overlay chunks on antenna changes and only breaks the missing antenna at Q5', () => {
    vi.stubGlobal(
      'Path2D',
      class {
        moveTo = vi.fn()
        lineTo = vi.fn()
      },
    )
    try {
      const data = useNmea()
      const extra = Array.from({ length: 1024 }, (_, i) =>
        mbRow({ sow_s: 207419.4 + 0.5 * i }, ','),
      )
      data.processRtkLibPosData(mbExample + extra.join('\n') + '\n')
      const role = ref<AntennaRole | null>('base')
      const overlay = useOverlayTrack(data.attitude, role)
      const base = overlay.value
      expect(base).toHaveLength(2)
      expect(base[0].lines.map((line) => line.length)).toEqual([2, 1021])
      expect(base[0].lines[0][0][0]).toBeCloseTo(39.98074438, 7)
      expect(base[0].path.moveTo).toHaveBeenCalledWith(
        expect.closeTo(-0.731671, 5),
        expect.closeTo(-0.949325, 5),
      )
      role.value = 'rover'
      const rover = overlay.value
      expect(rover.map((chunk) => chunk.role)).toEqual(['rover', 'rover'])
      expect(rover[0].lines.map((line) => line.length)).toEqual([1024])
      expect(rover[0].lines[0][0][0]).toBeCloseTo(39.98075293, 7)
      expect(rover[0].path.moveTo).toHaveBeenCalledWith(expect.closeTo(0, 9), expect.closeTo(0, 9))
      expect(rover[1].lines[0][0]).toEqual(rover[0].lines[0].at(-1))
      expect(gridAntennaPoint(data.attitude.history.value, 2, 'base')).toBeUndefined()
      expect(gridAntennaPoint(data.attitude.history.value, 2, 'rover')).toBeDefined()
      role.value = null
      expect(overlay.value).toEqual([])
      role.value = 'base'
      expect(overlay.value[0].lines).toEqual(base[0].lines)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('aims from Base to Rover and clears overlapping endpoint markers', () => {
    const base = { x: 100, y: 100 }
    const size = { x: 200, y: 200 }
    const arrow = (x: number, y: number) => baseToRoverArrow(base, { x, y }, 10, size)
    expect(arrow(100, 20)).toEqual({ x: 100, y: 60, angle: 0 })
    expect(arrow(180, 100)?.angle).toBe(90)
    expect(arrow(100, 180)?.angle).toBe(180)
    expect(arrow(20, 100)?.angle).toBe(270)
    expect(arrow(100, 100)).toBeNull()
    expect(arrow(100.1, 100)?.x).toBeGreaterThan(120)
    expect(arrow(99.9, 100)?.x).toBeLessThan(80)
    expect(arrow(100, -500)?.y).toBeGreaterThan(0)
  })

  it('updates live antenna points on append, same-epoch correction and reset', () => {
    const data = useNmea()
    const role = ref<AntennaRole>('base')
    const grid = useAntennaTrack(data.attitude, role, 'grid')
    const append = (t: number, corrections = {}) =>
      data.processRtkLibPosData(mbRow({ sow_s: t, ...corrections }) + '\n')
    append(1)
    const first = grid.value!.points[0]
    append(2)
    expect(grid.value!.points[0]).toBe(first)
    append(2, { base_x_m: -2181978.4 })
    expect(grid.value!.points).toHaveLength(2)
    expect(grid.value!.points[1][0]).not.toBeCloseTo(first[0], 4)
    append(24)
    expect([...grid.value!.breaks]).toEqual([2])
    data.clearData()
    expect(grid.value).toBeNull()
    append(42)
    expect(grid.value!.points).toHaveLength(1)
    expect(grid.value!.breaks.size).toBe(0)
  })

  it('keeps solver playback isolated and rebuilds the selected MB record instead of the latest one', () => {
    const solver = createGnssSolverSession()
    solver.begin('a', 'post')
    solver.append(mbExample)
    expect(solver.epochs.value).toBe(4)
    expect(solver.qualityCounts.value).toEqual({ 1: 2, 2: 1, 5: 1 })
    expect(useNmea().attitude.history.value.length).toBe(0)
    solver.attachTimeline()
    solver.display.timeline.seekElapsedTime(0)
    expect(solver.currentSolution.value?.movingBase?.heading).toBeCloseTo(359.8, 5)
    expect(solver.currentSolution.value?.sde).toBeCloseTo(0.008069, 7)
    solver.display.timeline.seekElapsedTime(1000)
    expect(solver.currentSolution.value?.movingBase).toMatchObject({
      quality: 5,
      base: null,
      heading: null,
    })
    solver.reset()
    expect(solver.display.data.attitude.history.value.length).toBe(0)
  })

  it('does not unwrap across a missing heading or time gap', () => {
    const data = useNmea()
    const input = [359, 0, 359, 0, 359].map((heading_deg, i) =>
      mbRow({ heading_deg, heading_valid: i === 3 ? 0 : 1, sow_s: [1, 2, 20, 21, 22][i] }),
    )
    data.processRtkLibPosData(input.join('\n') + '\n')
    const history = data.attitude.history.value
    expect(input.map((_, i) => history.getValue('HEADING', i))).toEqual([359, 360, 359, null, 359])
    expect(history.extractSeries('HEADING', 0, 4, 100).segments).toEqual([0, 2, 2, 1, 3, 1])
  })

  it('keeps a 27-column fallback as an empty epoch between two fixes in both workspaces', () => {
    const input = [
      mbRow({ sow_s: 5 }, ',', 27),
      '2311,6,1,0,0,0,0' + ','.repeat(20),
      mbRow({ sow_s: 7 }, ',', 27),
    ]
    const post = new RtkPostSolutionParser('moving-base-csv', 'tow')
    for (const line of input) post.addLine(line)
    expect(post.finish(0)).toMatchObject({ epochs: 3, fixed: 2, other: 1 })
    const data = useNmea()
    const solver = createGnssSolverSession()
    solver.begin('legacy', 'post')
    for (const row of input) {
      data.processRtkLibPosData(row + '\n')
      solver.append(row + '\n')
    }
    const timeline = createFileTimeline()
    timeline.attachTimeline(data.statusEpochHistory.value, {
      mode: 'loaded',
      applyEpoch: data.applyTimelineEpoch,
    })
    solver.attachTimeline()
    expect(solver.epochs.value).toBe(3)
    expect(data.mapTrackPoints.value.length).toBeLessThanOrEqual(2)
    for (const [t, a] of [
      [timeline, data.attitude],
      [solver.display.timeline, solver.display.data.attitude],
    ] as const) {
      const reading = a.current(t)
      expect(a.validCount.value).toBe(2)
      expect(a.history.value.length).toBe(3)
      t.seekElapsedTime(1000)
      expect(reading.value).toMatchObject({
        rover: null,
        base: null,
        heading: null,
        pitch: null,
        mb: { legacy: true, solved: true, quality: null },
      })
    }
    expect(solver.currentSolution.value).toBeNull()
    expect(useGnssStore().status.latitude).toBe('')
    expect(useGnssStore().status.satsUsed).toBe('')
    solver.display.timeline.seekElapsedTime(0)
    expect(solver.currentSolution.value?.latitude).toBeCloseTo(39.98075293, 7)
    solver.reset()
  })
})
