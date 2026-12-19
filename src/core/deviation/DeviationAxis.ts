import { GNSS_MIN_VISIBLE_SPAN_METERS, type DeviationViewport } from './DeviationViewport'

export function formatDistance(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  const numericValue = Number(value)
  if (Math.abs(numericValue) < 0.01) return `${(numericValue * 100).toFixed(2)} cm`
  return `${numericValue.toFixed(2)} m`
}

/** 轴刻度纯数字（rtkplot numText 口径：小数位由刻度步长决定，单位集中到右下角标尺） */
export function formatTickNumber(value: number, step: number): string {
  const decimals = Math.min(4, Math.max(0, Math.floor(0.9 - Math.log10(step))))
  return value.toFixed(decimals)
}

/** rtkplot 口径刻度单位：mm/cm/m/km 择一 */
export function formatScaleLabel(meters: number): string {
  if (meters < 0.0099) return `${Number((meters * 1000).toPrecision(3))} mm`
  if (meters < 0.999) return `${(meters * 100).toFixed(0)} cm`
  if (meters < 999) return `${meters.toFixed(0)} m`
  return `${(meters / 1000).toFixed(0)} km`
}

export function niceTickStep(span: number, targetTicks = 12): number {
  if (!Number.isFinite(span) || span <= 0) return 1
  const rough = span / targetTicks
  const exp = Math.floor(Math.log10(rough))
  const fraction = rough / Math.pow(10, exp)
  let step = 10
  if (fraction <= 2) step = 2
  else if (fraction <= 5) step = 5
  return Math.max(GNSS_MIN_VISIBLE_SPAN_METERS, step * Math.pow(10, exp))
}

export function formatStatMeters(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  const abs = Math.abs(value)
  if (abs >= 100) return `${value.toFixed(1)} m`
  if (abs >= 1) return `${value.toFixed(3)} m`
  return `${value.toFixed(4)} m`
}

export interface DeviationAxisOptions {
  width: number
  height: number
  axisDpr: number
  colors: { text: string; grid: string; border: string }
  viewport: DeviationViewport
}

export function renderDeviationAxis(
  ctx: CanvasRenderingContext2D,
  { width, height, axisDpr, colors, viewport }: DeviationAxisOptions,
) {
  const { xMin, xMax, yMin, yMax } = viewport
  const xSpan = xMax - xMin,
    ySpan = yMax - yMin
  if (!(
    width > 0 &&
    height > 0 &&
    xSpan > 0 &&
    ySpan > 0 &&
    Number.isFinite(xSpan) &&
    Number.isFinite(ySpan)
  ))
    return
  const dataToScreenX = (x: number) => ((x - xMin) / xSpan) * width
  const dataToScreenY = (y: number) => height - ((y - yMin) / ySpan) * height

  ctx.save()
  ctx.setTransform(axisDpr, 0, 0, axisDpr, 0, 0)
  ctx.clearRect(0, 0, width, height)

  // 两轴共用同一步长：等比例视口下网格为正方形，且比稀疏的 6 格线密一倍
  const step = niceTickStep(Math.max(Math.min(xSpan, ySpan), Math.max(xSpan, ySpan) / 64))
  const xStep = step
  const yStep = step

  const xStart = Math.ceil(xMin / xStep) * xStep
  const xEnd = Math.floor(xMax / xStep) * xStep
  const yStart = Math.ceil(yMin / yStep) * yStep
  const yEnd = Math.floor(yMax / yStep) * yStep

  ctx.strokeStyle = colors.grid
  ctx.lineWidth = 1
  ctx.setLineDash([4, 4])
  ctx.font = '12px sans-serif'
  // 轴数值用主文字色：textMuted 在浅色主题下偏灰难以辨认
  ctx.fillStyle = colors.text

  // Vertical grid lines and x-axis labels at the bottom edge.
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  for (let i = 0; i < 1024; i++) {
    const x = xStart + i * xStep
    if (x > xEnd + 1e-9) break
    const sx = dataToScreenX(x)
    ctx.beginPath()
    ctx.moveTo(sx, 0)
    ctx.lineTo(sx, height)
    ctx.stroke()
    ctx.fillText(formatTickNumber(x, xStep), sx, height - 18)
  }

  // Horizontal grid lines and y-axis labels at the left edge.
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  for (let i = 0; i < 1024; i++) {
    const y = yStart + i * yStep
    if (y > yEnd + 1e-9) break
    const sy = dataToScreenY(y)
    ctx.beginPath()
    ctx.moveTo(0, sy)
    ctx.lineTo(width, sy)
    ctx.stroke()
    ctx.fillText(formatTickNumber(y, yStep), 8, sy)
  }

  // Origin cross lines (solid, slightly thicker).
  ctx.setLineDash([])
  ctx.strokeStyle = colors.border
  ctx.lineWidth = 1.5
  if (xMin <= 0 && xMax >= 0) {
    const sx = dataToScreenX(0)
    ctx.beginPath()
    ctx.moveTo(sx, 0)
    ctx.lineTo(sx, height)
    ctx.stroke()
  }
  if (yMin <= 0 && yMax >= 0) {
    const sy = dataToScreenY(0)
    ctx.beginPath()
    ctx.moveTo(0, sy)
    ctx.lineTo(width, sy)
    ctx.stroke()
  }

  ctx.restore()
  return { barLength: (step / xSpan) * width, label: formatScaleLabel(step) }
}
