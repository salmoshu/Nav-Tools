import { expect, test } from '@playwright/test'

test('retains all 12 hours at 10 Hz while updating a bounded deviation plot', async ({ page }) => {
  test.setTimeout(240000)
  await page.route('https://**', (route) => route.abort())
  await page.addInitScript(() => localStorage.setItem('nav-tools:locale', 'en-US'))
  const panel = encodeURIComponent(
    JSON.stringify({
      componentName: 'GnssDeviation',
      windowId: 'gnss-deviation',
      title: 'Deviation',
    }),
  )
  await page.goto('/#card/' + panel)
  await expect(page.locator('.deviation-container')).toBeVisible()
  const result = await page.evaluate(async () => {
    const { useNmea } = await import('/src/composables/gnss/useNmea.ts')
    const { calculateNmeaChecksum } = await import('/src/core/data/NmeaStreamParser.ts')
    const receiver = useNmea()
    receiver.clearData()
    const count = 12 * 3600 * 10
    function gga(index: number) {
      const time = new Date(18 * 3600000 + index * 100)
        .toISOString()
        .slice(11, 21)
        .replaceAll(':', '')
      const point = index % 10 === 9 ? '12100.006280,E,1' : '12100.000000,E,4'
      const body = '$GNGGA,' + time + ',3100.000000,N,' + point + ',18,0.9,15,M,0,M,,'
      return body + '*' + calculateNmeaChecksum(body) + '\r\n'
    }
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    const start = performance.now()
    receiver.beginBulkImport()
    try {
      for (let chunk = 0; chunk < count; chunk += 600) {
        let text = ''
        for (let i = chunk; i < chunk + 600; i++) text += gga(i)
        receiver.processRawData(text)
      }
      receiver.rebuildMapTrackFromPositionHistory()
      receiver.rebuildDeviationFromPositionHistory()
    } finally {
      receiver.endBulkImport()
    }
    await frame()
    await frame()
    const bulkMs = performance.now() - start
    const history = receiver.positionEpochHistory.value
    const original = history.getValue
    let reads = 0
    history.getValue = function (...args: Parameters<typeof original>) {
      reads++
      return original.apply(this, args)
    }
    const delay: number[] = []
    const updated = 50
    try {
      for (let step = 0; step < updated; step++) {
        const before = performance.now()
        receiver.processRawData(gga(count + step))
        await frame()
        const dt = performance.now() - before
        delay.push(dt)
        await new Promise((resolve) => setTimeout(resolve, Math.max(0, 100 - dt)))
      }
    } finally {
      history.getValue = original
    }
    return {
      bulkMs: Math.round(bulkMs),
      p95UntilNextFrameMs: Math.round(
        delay.sort((a, b) => a - b)[Math.ceil(delay.length * 0.95) - 1],
      ),
      reads,
      total: history.length,
      displayed: receiver.deviationPoints.value.length,
    }
  })
  console.log('GNSS 432000 + 50', result)
  expect(result.total).toBe(432050)
  expect(result.displayed).toBeLessThanOrEqual(43200)
  // One full historic rescan would read at least 432000 rows. Avoid machine-dependent timeouts as performance assertions.
  expect(result.reads).toBeLessThan(432000)
  const bottom = page.getByTestId('deviation-bottom-status')
  await expect(bottom).toContainText('06:00:04.900')
  await page.locator('.tracking-switch').click()
  await expect(bottom).toContainText('N = 432050')
  await expect(bottom.locator('[data-quality="4"]')).toHaveText('Fix:388845 (90.00%)')
  await expect(bottom.locator('[data-quality="1"]')).toHaveText('Single:43205 (10.00%)')
})
