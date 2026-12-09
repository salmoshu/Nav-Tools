export function drawCurrentTrackMarker(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string,
  pixelRatio: number,
): void {
  context.save()
  context.fillStyle = color
  context.beginPath()
  context.arc(x, y, radius, 0, Math.PI * 2)
  context.fill()
  context.strokeStyle = '#ffffff'
  context.lineWidth = 2

  const blur = 5
  const outerRadius = radius + context.lineWidth / 2
  const extent = outerRadius + 3 * blur
  const exterior = new Path2D()
  exterior.rect(x - extent, y - extent, 2 * extent, 2 * extent)
  exterior.moveTo(x + outerRadius, y)
  exterior.arc(x, y, outerRadius, 0, Math.PI * 2)

  context.save()
  context.clip(exterior, 'evenodd')
  context.shadowColor = 'rgba(0, 0, 0, 0.8)'
  context.shadowBlur = blur * pixelRatio
  context.stroke()
  context.restore()
  context.stroke()
  context.restore()
}
