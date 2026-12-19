import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const mapSource = readFileSync('src/components/windows/gnss/GnssMap.vue', 'utf8')
const deviationSource = readFileSync(
  'src/components/windows/gnss/GnssDeviation.vue',
  'utf8',
).replace(/\r\n/g, '\n')

describe('GNSS default tracking', () => {
  it('starts Map tracking enabled and does not disable it for file timelines', () => {
    expect(mapSource).toContain('const isTracking = ref(true)')
    expect(mapSource).not.toContain('if (active) isTracking.value = false')
    expect(mapSource).toContain('fileTimeline.active.value && !isTracking.value')
  })

  it('uses a full-track overview for files and enables tracking for live input', () => {
    expect(deviationSource).toContain('const isTracking = ref(true)')
    expect(deviationSource).toContain('watch(\n  [fileTimeline.active, fileTimeline.indexing],')
    expect(deviationSource).toContain('isTracking.value = !active')
    expect(deviationSource).toContain('fileTimeline.active.value &&')
    expect(deviationSource).toContain('!isTracking.value &&')
  })
})
