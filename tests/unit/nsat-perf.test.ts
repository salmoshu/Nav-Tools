import { describe, expect, it, beforeAll } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useNmea } from '@/composables/gnss/useNmea'
import { receiverEpochs } from '../fixtures/GnssStream'

const EPOCHS = 6441
const LINES = 88000
describe('NSat history over a 10 Hz receiver stream', () => {
  let data: ReturnType<typeof useNmea>
  let elapsed: number
  beforeAll(() => {
    setActivePinia(createPinia())
    data = useNmea()
    data.clearData()
    const lines = Array.from(receiverEpochs(EPOCHS, LINES - EPOCHS * 13)).flat()
    expect(lines.length).toBe(LINES)
    const start = performance.now()
    data.beginBulkImport()
    try {
      for (const line of lines) data.parseNmea(line)
    } finally {
      data.endBulkImport()
    }
    elapsed = performance.now() - start
  }, 30000)

  it('processes 88k verified receiver sentences within the import budget', () => {
    expect(elapsed).toBeLessThan(8000)
    expect(data.satelliteSnrData.value.length).toBeGreaterThan(0)
  })

  it('keeps all complete 32-satellite GSV cycles with position and speed', () => {
    const history = data.satelliteEpochHistory.value
    expect(history.length).toBe(EPOCHS)
    expect(history.getSample(EPOCHS - 1)).toMatchObject({
      time: '09:23:27.800',
      total: 32,
      complete: true,
    })
    expect(data.positionEpochHistory.value.length).toBe(EPOCHS)
    expect(data.speedEpochHistory.value.length).toBe(EPOCHS)
    expect(data.speedEpochHistory.value.getValue('SPEED', EPOCHS - 1)).not.toBeNull()
  })
})
