import { expect, test, type Page } from '@playwright/test'
import { mbExample, mbRow, mbSingle } from '../fixtures/moving-base'
import { headingExample } from '../fixtures/nmea-heading'

function nmeaEpoch(second: number): string {
  const body = `GNGGA,1235${String(second).padStart(2, '0')},4807.038,N,01131.000,E,4,18,0.9,545.4,M,46.9,M,,`
  const checksum = [...body].reduce((sum, character) => sum ^ character.charCodeAt(0), 0)
  return `$${body}*${checksum.toString(16).toUpperCase().padStart(2, '0')}\r\n`
}

function posEpoch(second: number): string {
  return `2024/04/26 03:21:${String(second).padStart(2, '0')}.000 39.980744192 116.476662780 63.7868 1 37 0.01 0.01 0.01\n`
}

async function dropText(page: Page, name: string, text: string) {
  return page.evaluate(
    async ({ name, text }) => {
      const { useDevice } = await import('/src/hooks/useDevice.ts')
      const { useNmea } = await import('/src/composables/gnss/useNmea.ts')
      const { useFileTimeline } = await import('/src/composables/useFileTimeline.ts')
      const transfer = new DataTransfer()
      transfer.items.add(new File([text], name, { type: 'text/plain' }))
      await useDevice().handleDrop(new DragEvent('drop', { dataTransfer: transfer }))
      return {
        epochs: useNmea().positionEpochHistory.value.length,
        timelineActive: useFileTimeline().active.value,
      }
    },
    { name, text },
  )
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('nav-tools:locale', 'en-US')
    Reflect.set(window, 'ipcRenderer', {
      invoke: async () => undefined,
      send: () => undefined,
      on: () => undefined,
      off: () => undefined,
    })
  })
  await page.route('https://*.tile.openstreetmap.org/**', (route) => route.abort())
  await page.goto('/')
  await page.locator('.application-card[data-application-id="gnss"]').click()
  await expect(page.locator('.deviation-container')).toBeVisible()
})

test('shows only the NMEA heading subset and clears the pointer on THS V and missing data', async ({
  page,
}) => {
  await dropText(page, 'dual.nmea', headingExample)
  const view = page.getByTestId('mb-view')
  await expect(view.getByTestId('mb-rate')).toContainText('60.0%')
  await expect(view.getByTestId('mb-base')).toHaveCount(0)
  await expect(view.getByTestId('mb-pitch')).toHaveCount(0)
  for (const [ms, heading] of [
    [0, '359.90°'],
    [500, '0.20°'],
    [1000, '—'],
    [1500, '—'],
    [2000, '0.50°'],
  ] as const) {
    await page.evaluate(async (t) => {
      const { useFileTimeline } = await import('/src/composables/useFileTimeline.ts')
      useFileTimeline().seekElapsedTime(t)
    }, ms)
    await expect(view.getByTestId('mb-heading')).toHaveText(heading)
    await expect(view.getByTestId('mb-heading-arrow')).toHaveCount(heading === '—' ? 0 : 1)
  }
  await view.getByTestId('mb-tab-angles').click()
  await expect(view.locator('.metric-chart')).toHaveCount(1)
  await dropText(page, 'ordinary.nmea', nmeaEpoch(0))
  await expect(view).toHaveCount(0)
})

test('detects each file independently when alternating NMEA and RTKLIB POS content', async ({
  page,
}) => {
  for (const file of [
    { name: 'first.nmea', text: nmeaEpoch(0) + nmeaEpoch(1), epochs: 2 },
    { name: 'second.pos', text: posEpoch(0) + posEpoch(1) + posEpoch(2), epochs: 3 },
    { name: 'nmea-named-as-pos.pos', text: nmeaEpoch(0) + nmeaEpoch(1), epochs: 2 },
    { name: 'pos-named-as-nmea.nmea', text: posEpoch(0), epochs: 1 },
    { name: 'third.backup', text: nmeaEpoch(0), epochs: 1 },
  ]) {
    expect(await dropText(page, file.name, file.text), file.name).toEqual({
      epochs: file.epochs,
      timelineActive: true,
    })
  }
})

test('MB imports respect the last view and fall back to the previous standard view on ordinary POS', async ({
  page,
}) => {
  const view = page.locator('.deviation-container .view-switch')
  const choose = async (name: string) => {
    await view.click()
    await page.getByRole('option', { name, exact: true }).click()
  }
  await choose('Position')
  await dropText(page, 'first.mb.csv', mbExample)
  await expect(view).toContainText('Position')
  await expect(page.getByTestId('mb-antenna')).toBeVisible()
  await choose('Baseline')
  await dropText(page, 'ordinary.pos', posEpoch(0))
  await expect(view).toContainText('Position')
  await expect(page.getByTestId('mb-view')).toHaveCount(0)
  await page.reload()
  await page.locator('.application-card[data-application-id="gnss"]').click()
  await expect(view).toContainText('Position')
  await dropText(page, 'second.mb.pos', mbRow() + '\n')
  await expect(view).toContainText('Baseline')
  await expect(page.getByTestId('mb-tab-components')).toBeVisible()
  await choose('Deviation')
  await dropText(page, 'third.mb.csv', mbExample)
  await expect(view).toContainText('Deviation')
  await expect(page.getByTestId('mb-base-track')).toBeVisible()
})

test('MB file view follows the shared cursor, keeps Q5 and disappears on ordinary POS', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setViewportSize({ width: 1440, height: 900 })
  expect(await dropText(page, 'run.mb.csv', mbExample)).toEqual({ epochs: 4, timelineActive: true })
  const panel = page.getByTestId('mb-view')
  const view = page.locator('.deviation-container .view-switch')
  await expect(view).toContainText('Deviation')
  await expect(page.getByTestId('mb-base-track')).toBeVisible()
  await expect(panel).toHaveCount(0)
  await view.click()
  await page.getByRole('option', { name: 'Attitude', exact: true }).click()
  await expect(panel).toBeVisible()
  await expect(panel.getByTestId('mb-rate')).toContainText('50.0%')
  const seek = async (ms: number) =>
    page.evaluate(async (t) => {
      const { useFileTimeline } = await import('/src/composables/useFileTimeline.ts')
      useFileTimeline().seekElapsedTime(t)
    }, ms)
  await seek(0)
  await expect(panel.getByTestId('mb-point')).toContainText('39.98075293')
  await expect(panel.getByTestId('mb-heading')).toHaveText('359.80°')
  const link = panel.getByTestId('mb-link-arrow')
  await expect(link).toHaveAttribute('transform', /rotate\(37\.62/)
  await panel.getByTestId('mb-base').click()
  await expect(panel.getByTestId('mb-point')).toContainText('39.98074438')
  await expect(panel.locator('.mb-point button')).toHaveText(['Rover', 'Base'])
  await expect(link).toHaveAttribute('transform', /rotate\(37\.62/)
  await expect(panel.getByTestId('mb-heading')).toHaveText('359.80°')
  await seek(500)
  await expect(panel.getByTestId('mb-heading')).toHaveText('0.10°')
  await expect(panel.getByTestId('mb-pitch')).toHaveText('—')
  await seek(1000)
  await expect(panel.getByTestId('mb-point')).toContainText('unavailable')
  await expect(panel.getByTestId('mb-link-arrow')).toHaveCount(0)
  await expect(panel.getByTestId('mb-heading-arrow')).toHaveCount(0)
  await expect(panel.getByTestId('mb-quality')).toContainText('Q5')
  await panel.getByTestId('mb-rover').click()
  await expect(panel.getByTestId('mb-point')).toContainText('Latitude')
  await panel.getByTestId('mb-tab-angles').click()
  await expect(panel.locator('.metric-chart')).toHaveCount(2)
  await panel.getByTestId('expand-axis-view').first().click()
  await expect(panel.locator('.metric-chart')).toHaveCount(1)
  await panel.getByTestId('collapse-axis-view').click()
  await expect(panel.locator('.metric-chart')).toHaveCount(2)
  await panel.getByTestId('mb-tab-precision').click()
  await expect(panel.locator('.metric-heading').first()).toContainText('Heading σ')
  await view.click()
  await page.getByRole('option', { name: 'Baseline', exact: true }).click()
  await panel.getByTestId('mb-tab-components').click()
  await expect(panel.locator('.metric-chart')).toHaveCount(3)
  await view.click()
  await page.getByRole('option', { name: 'Deviation', exact: true }).click()
  await expect(page.getByTestId('mb-base-track')).toBeVisible()
  await seek(0)
  await page.locator('.deviation-container .layer-icon-button').last().click()
  const arrow = page.locator('.mb-link-arrow')
  await expect(arrow).toBeVisible()
  // The synthetic true heading is 359.8°, while the physical B → R vector points northeast.
  await expect(arrow).toHaveAttribute('style', /rotate\(37\./)
  await expect(page.locator('.mb-base-track')).toHaveAttribute('stroke-dasharray', '5 4')
  await expect(page.locator('.mb-rover-track')).toHaveCount(0)
  const toolbar = page.locator('.deviation-container .control-panel')
  const toolbarHeight = await toolbar.evaluate((el) => el.clientHeight)
  await page.getByTestId('mb-antenna').click()
  await expect(page.getByRole('option')).toHaveText(['Rover', 'Base'])
  await page.getByRole('option', { name: 'Base', exact: true }).click()
  await expect(page.getByTestId('mb-rover-track')).toContainText('Show Rover track')
  expect(await toolbar.evaluate((el) => el.clientHeight)).toBe(toolbarHeight)
  await expect(page.locator('.mb-base-track')).toHaveCount(0)
  await expect(page.locator('.mb-rover-track')).toHaveAttribute('stroke-dasharray', '5 4')
  await expect(arrow).toHaveAttribute('style', /rotate\(37\./)
  await page.getByTestId('mb-rover-track').click()
  await expect(page.locator('.mb-rover-track')).toHaveCount(0)
  await expect(arrow).toBeVisible()
  await seek(1000)
  await expect(page.locator('.mb-other-point')).toHaveCount(0)
  await expect(arrow).toHaveCount(0)
  await seek(1500)
  await expect(page.locator('.mb-other-point')).toBeVisible()
  await expect(arrow).toHaveAttribute('style', /rotate\(37\./)
  await expect(page.locator('.mb-map-heading')).toHaveCount(0)
  await dropText(page, 'plain.pos', posEpoch(0))
  await expect(panel).toHaveCount(0)
  await expect(arrow).toHaveCount(0)
  await expect(page.getByTestId('mb-base-track')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('MB grid and map pick the selected antenna trajectory independently of the dashed overlay', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  // At 500 ms Base occupies the first Rover position. Picking against Rover would seek to 0 ms.
  const second = mbRow(
    {
      sow_s: 207417.9,
      rover_x_m: -2181978.800007,
      rover_y_m: 4380805.581096,
      rover_z_m: 4076388.883681,
      base_x_m: -2181978.396924,
      base_y_m: 4380806.41294,
      base_z_m: 4076388.118449,
    },
    ',',
  )
  await dropText(page, 'antenna.mb.csv', [mbRow({}, ','), second, mbSingle, ''].join('\n'))
  const seek = (ms: number) =>
    page.evaluate(async (t) => {
      const { useFileTimeline } = await import('/src/composables/useFileTimeline.ts')
      useFileTimeline().seekElapsedTime(t)
    }, ms)
  const elapsed = () =>
    page.evaluate(async () => {
      const { useFileTimeline } = await import('/src/composables/useFileTimeline.ts')
      return useFileTimeline().elapsedMilliseconds.value
    })
  const card = page.locator('.deviation-container')
  const choose = async (name: string) => {
    await card.getByTestId('mb-antenna').click()
    await page.getByRole('option', { name, exact: true }).click()
  }
  const track = card.locator('.tracking-switch')
  const grid = card.locator('canvas.chart')
  const tooltip = card.locator('.deviation-tooltip')
  const status = card.getByTestId('deviation-bottom-status')
  await page.evaluate(() => {
    const { rotate } = CanvasRenderingContext2D.prototype
    CanvasRenderingContext2D.prototype.rotate = function (angle) {
      if (this.canvas.classList.contains('axis-layer')) {
        this.canvas.dataset.arrowDegrees = ((angle * 180) / Math.PI).toFixed(2)
      }
      rotate.call(this, angle)
    }
  })
  const axis = card.locator('canvas.axis-layer')
  await seek(0)
  await expect(grid).toBeVisible()
  await choose('Base')
  await expect(status).toContainText('N = 2')
  await expect(card.getByTestId('mb-base-track')).toHaveCount(0)
  await expect(card.getByTestId('mb-rover-track')).toBeChecked()
  await expect(axis).toHaveAttribute('data-arrow-degrees', '37.62')
  await track.click()
  await expect(status).toContainText('E = -0.7317 m')
  const firstTime = '2024-04-23 09:36:39.400 UTC'
  await expect(status).toContainText(firstTime)
  await grid.hover()
  await expect(tooltip).toBeVisible()
  await expect(tooltip).toContainText('(-0.73 m, -0.95 m)')
  await axis.evaluate((el) => el.removeAttribute('data-arrow-degrees'))
  await choose('Rover')
  await expect(card.getByTestId('mb-base-track')).toBeChecked()
  await expect(axis).toHaveAttribute('data-arrow-degrees', '37.62')
  await axis.evaluate((el) => el.removeAttribute('data-arrow-degrees'))
  await card.getByTestId('mb-base-track').click()
  await expect(axis).toHaveAttribute('data-arrow-degrees', '37.62')
  await card.getByTestId('mb-base-track').click()
  await expect(status).toContainText(firstTime)
  await grid.hover()
  await expect(tooltip).toContainText('(0.00 cm, 0.00 cm)')

  await choose('Base')
  await seek(500)
  await expect(status).toContainText('E = 0.0000 m')
  await track.click()
  await seek(0)
  await grid.dblclick()
  await expect.poll(elapsed).toBe(500)
  await track.click()
  await seek(0)
  await card.locator('.layer-icon-button').last().click()
  const map = card.locator('.map-view')
  const marker = map.locator('.leaflet-marker-pane path')
  const mapTip = map.locator('.leaflet-tooltip')
  for (const [role, latitude] of [
    ['Base', '39.9807444'],
    ['Rover', '39.9807529'],
  ]) {
    if (role !== 'Base') await choose(role)
    const secondary = role === 'Base' ? 'rover' : 'base'
    await expect(map.locator(`.mb-${secondary}-track`)).toHaveAttribute('stroke', '#1677ed')
    await expect(map.locator(`.mb-${role.toLowerCase()}-track`)).toHaveCount(0)
    await expect(map.locator('.mb-link-arrow')).toHaveAttribute('style', /rotate\(37\./)
    await expect(marker).toBeVisible()
    await expect
      .poll(async () => {
        const m = await marker.boundingBox()
        const b = await map.boundingBox()
        return m && b
          ? Math.hypot(
              m.x + m.width / 2 - b.x - b.width / 2,
              m.y + m.height / 2 - b.y - b.height / 2,
            )
          : Infinity
      })
      .toBeLessThan(3)
    await map.hover()
    await expect(mapTip).toContainText(latitude)
  }
  await choose('Base')
  await seek(500)
  await expect(status).toContainText('E = 0.0000 m')
  await map.hover()
  await expect(mapTip).toContainText('39.9807529')
  await track.click()
  await seek(0)
  await map.dblclick()
  await expect.poll(elapsed).toBe(500)
  await track.click()
  await seek(1000)
  await expect(marker).toHaveCount(0)
  await expect(status).toContainText('unavailable')
  await choose('Rover')
  await expect(marker).toBeVisible()
  await track.click()
  await expect(status).toContainText('N = 3')
  await seek(0)
  const rover = await marker.boundingBox()
  await choose('Base')
  await expect
    .poll(async () => {
      const base = await marker.boundingBox()
      return base && rover && base.x < rover.x - 10 && base.y > rover.y + 10
    })
    .toBe(true)
})

test('normalizes backward MB playback before indexing messages and coordinates', async ({
  page,
}) => {
  const data = [15, 14, 13].map((t) => mbRow({ sow_s: t, heading_deg: t })).join('\n')
  expect(await dropText(page, 'backward.mb.pos', data)).toEqual({ epochs: 3, timelineActive: true })
  await expect(page.getByTestId('mb-base-track')).toBeVisible()
  await page.locator('.deviation-container .view-switch').click()
  await page.getByRole('option', { name: 'Attitude', exact: true }).click()
  await expect(page.getByTestId('mb-heading')).toHaveText('15.00°')
  const duration = await page.evaluate(async () => {
    const { useFileTimeline } = await import('/src/composables/useFileTimeline.ts')
    useFileTimeline().seekElapsedTime(0)
    return useFileTimeline().durationMilliseconds.value
  })
  expect(duration).toBe(2000)
  await expect(page.getByTestId('mb-heading')).toHaveText('13.00°')
})

test('matches the loading progress track to the file playback slider', async ({ page }) => {
  await page.evaluate(async () => {
    const { useFileTimeline } = await import('/src/composables/useFileTimeline.ts')
    const timeline = useFileTimeline()
    timeline.beginIndexing()
    timeline.updateIndexingProgress(48)
  })
  const progress = page.locator('.file-timeline .file-progress-track')
  await expect(progress).toBeVisible()
  await expect(progress).toHaveAttribute('aria-valuenow', '48')
  await expect(progress).toHaveCSS('height', '6px')
  await expect(progress).toHaveCSS('background-image', /linear-gradient.*48%/)
  const loading = await progress.boundingBox()
  async function setPercent(value: number) {
    await page.evaluate(async (percent) => {
      const { useFileTimeline } = await import('/src/composables/useFileTimeline.ts')
      useFileTimeline().updateIndexingProgress(percent)
    }, value)
    await expect(progress).toHaveAttribute('aria-valuenow', String(value))
  }
  await setPercent(99)
  const before = await progress.boundingBox()
  await setPercent(100)
  const after = await progress.boundingBox()
  expect(Math.abs(before!.x - after!.x)).toBeLessThan(1)
  expect(Math.abs(before!.width - after!.width)).toBeLessThan(1)

  await dropText(page, 'playback.nmea', nmeaEpoch(0) + nmeaEpoch(1))
  const slider = page.locator('.file-timeline .timeline-slider:visible')
  await expect(slider).toBeVisible()
  const playback = await slider.boundingBox()
  expect(Math.abs(loading!.width - playback!.width)).toBeLessThanOrEqual(4)
})

test('loads GNSS text with a non-standard suffix through the file dialog', async ({ page }) => {
  await page.getByTitle('Input', { exact: true }).click()
  const dialog = page.locator('.data-input-dialog')
  await page.getByRole('tab', { name: /File Input/ }).click()
  const fileChooser = page.waitForEvent('filechooser')
  await dialog.getByRole('button', { name: 'Select File', exact: true }).click()
  await (
    await fileChooser
  ).setFiles({
    name: 'receiver.capture',
    mimeType: 'text/plain',
    buffer: Buffer.from(posEpoch(0) + posEpoch(1)),
  })
  await dialog.getByRole('button', { name: 'OK', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(page.locator('.file-timeline')).toBeVisible()
  await expect(page.locator('.timeline-epoch')).toContainText('/ 2')
})
