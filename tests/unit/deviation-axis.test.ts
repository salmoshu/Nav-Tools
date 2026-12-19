import { expect, it, vi } from 'vitest'
import {
  formatScaleLabel,
  formatStatMeters,
  renderDeviationAxis,
} from '@/core/deviation/DeviationAxis'

function drawing() {
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    setLineDash: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    fillText: vi.fn(),
  }
  const render = (span: number) =>
    renderDeviationAxis(ctx as unknown as CanvasRenderingContext2D, {
      width: 600,
      height: 300,
      axisDpr: 2,
      viewport: { xMin: -span, xMax: span, yMin: -1.5, yMax: 1.5 },
      colors: { text: '#111', grid: '#333', border: '#666' },
    })
  return { ctx, render }
}
it('reports the measured CSS scale length and paints bare ticks using the current DPI', () => {
  const { ctx, render } = drawing()
  expect(render(3)).toEqual({ barLength: 50, label: '50 cm' })
  expect(ctx.setTransform).toHaveBeenCalledWith(2, 0, 0, 2, 0, 0)
  expect(ctx.fillText.mock.calls.length).toBeGreaterThan(10)
  for (const [tick] of ctx.fillText.mock.calls) expect(tick).toMatch(/^-?\d+(?:\.\d+)?$/)
  expect(ctx.restore).toHaveBeenCalledTimes(1)
})
it('bounds grid work for an extreme aspect ratio and skips empty viewports', () => {
  const { ctx, render } = drawing()
  expect(render(0)).toBeUndefined()
  expect(render(Infinity)).toBeUndefined()
  expect(render(1e9)?.barLength).toBeGreaterThan(0)
  expect(ctx.stroke.mock.calls.length).toBeLessThan(1030)
  expect(formatScaleLabel(0.005)).toBe('5 mm')
  expect(formatScaleLabel(5000)).toBe('5 km')
  expect(formatStatMeters(0)).toBe('0.0000 m')
  expect(formatStatMeters(null)).toBe('—')
})
