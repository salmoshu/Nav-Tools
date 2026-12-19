import { expect, test, type Page } from '@playwright/test'
import { calculateNmeaChecksum } from '../../src/core/data/NmeaStreamParser'

function nmea(body: string): string {
  return `$${body}*${calculateNmeaChecksum(`$${body}`)}`
}

function coordinate(value: number, longitude = false): string {
  const degrees = Math.floor(Math.abs(value))
  const minutes = (Math.abs(value) - degrees) * 60
  return `${String(degrees).padStart(longitude ? 3 : 2, '0')}${minutes.toFixed(7).padStart(10, '0')}`
}

function nmeaTrack(count = 3): string {
  return Array.from({ length: count }, (_, index) => {
    const time = `03000${index}.00`
    const latitude = coordinate(39.98 + index * 0.00001)
    const longitude = coordinate(116.47 + index * 0.00001, true)
    return [
      nmea(`GPGGA,${time},${latitude},N,${longitude},E,4,18,0.8,61.0,M,46.9,M,,`),
      nmea(`GPRMC,${time},A,${latitude},N,${longitude},E,0.0,0.0,260424,,,R`),
    ].join('\n')
  }).join('\n')
}

function posTrack(year = 2024): string {
  return Array.from(
    { length: 3 },
    (_, index) =>
      `${year}/04/26 03:00:0${index}.000 ${(39.98 + index * 0.00001).toFixed(9)} ${(116.47 + index * 0.00001).toFixed(9)} 61.000 1 18 0.01 0.01 0.02 0 0 0 0 0`,
  ).join('\n')
}

function referencePosTrack(slot: number): string {
  return Array.from(
    { length: 3 },
    (_, index) =>
      `2024/04/26 03:00:0${index}.000 ${(39.98 + index * 0.00001 + slot * 0.000001).toFixed(9)} ${(116.47 + index * 0.00001 + slot * 0.000002).toFixed(9)} ${(61 + slot).toFixed(3)} 1 18 0.01 0.01 0.02 0 0 0 0 0`,
  ).join('\n')
}

function mainTrack(): string {
  return Array.from(
    { length: 4 },
    (_, index) =>
      `2024/04/26 03:00:0${index}.000 ${(39.98 + index * 0.00001).toFixed(9)} ${(116.47 + index * 0.00001).toFixed(9)} 60.000 1 18`,
  ).join('\n')
}

async function openDeviation(page: Page, mainTrackSource: boolean | string = true): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem('nav-tools:locale', 'en-US')
    const clearRect = CanvasRenderingContext2D.prototype.clearRect
    CanvasRenderingContext2D.prototype.clearRect = function (...args: unknown[]) {
      if (this.canvas.classList.contains('metric-axis')) Reflect.set(this.canvas, '__yTicks', [])
      return Reflect.apply(clearRect, this, args)
    }
    const fillText = CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText = function (text: string, ...args: unknown[]) {
      if (
        this.canvas.classList.contains('metric-axis') &&
        this.textAlign === 'right' &&
        this.textBaseline === 'middle'
      ) {
        const ticks = (Reflect.get(this.canvas, '__yTicks') ?? []) as number[]
        ticks.push(Number(text))
        Reflect.set(this.canvas, '__yTicks', ticks)
      }
      return Reflect.apply(fillText, this, [text, ...args])
    }
    const originalGetContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (type: string, ...args: unknown[]) {
      const context = Reflect.apply(originalGetContext, this, [type, ...args]) as
        (WebGLRenderingContext & { drawArrays: (...params: unknown[]) => void }) | null
      if (
        context &&
        (type === 'webgl' || type === 'webgl2') &&
        this.dataset.testid === 'comparison-canvas' &&
        !Reflect.get(context, '__comparisonWrapped')
      ) {
        Reflect.set(context, '__comparisonWrapped', true)
        const bufferSubData = context.bufferSubData.bind(context)
        context.bufferSubData = (...params: unknown[]) => {
          const data = params[2] as ArrayLike<number>
          if (data.length >= 6) {
            const colors = (Reflect.get(window, '__comparisonVertexColors') ?? []) as number[][]
            colors.push([data[2], data[3], data[4], data[5]])
            Reflect.set(window, '__comparisonVertexColors', colors)
          }
          return Reflect.apply(bufferSubData, context, params)
        }
        const drawArrays = context.drawArrays.bind(context)
        const uniformMatrix3fv = context.uniformMatrix3fv.bind(context)
        context.uniformMatrix3fv = (...params: unknown[]) => {
          const matrix = params[2] as ArrayLike<number>
          Reflect.set(window, '__comparisonViewportTransform', Array.from(matrix))
          return Reflect.apply(uniformMatrix3fv, context, params)
        }
        context.drawArrays = (...params: unknown[]) => {
          const counts = (Reflect.get(window, '__comparisonDrawCounts') ?? []) as number[]
          counts.push(Number(params[2]))
          Reflect.set(window, '__comparisonDrawCounts', counts)
          const result = Reflect.apply(drawArrays, context, params)
          const pixels = new Uint8Array(context.canvas.width * context.canvas.height * 4)
          context.readPixels(
            0,
            0,
            context.canvas.width,
            context.canvas.height,
            context.RGBA,
            context.UNSIGNED_BYTE,
            pixels,
          )
          let visiblePixels = 0
          for (let index = 3; index < pixels.length; index += 4) {
            if (pixels[index] > 0) visiblePixels += 1
          }
          Reflect.set(window, '__comparisonVisiblePixels', visiblePixels)
          return result
        }
      }
      if (
        context &&
        (type === 'webgl' || type === 'webgl2') &&
        this.classList.contains('metric-plot') &&
        !Reflect.get(context, '__metricWrapped')
      ) {
        Reflect.set(context, '__metricWrapped', true)
        let currentColor: number[] = []
        const uniform4fv = context.uniform4fv.bind(context)
        context.uniform4fv = (...params: unknown[]) => {
          currentColor = Array.from(params[1] as ArrayLike<number>)
          return Reflect.apply(uniform4fv, context, params)
        }
        const drawArrays = context.drawArrays.bind(context)
        context.drawArrays = (mode: number, _first: number, count: number) => {
          if (mode === context.POINTS && count > 0) {
            const draws = (Reflect.get(window, '__metricPointDraws') ?? []) as object[]
            draws.push({ color: [...currentColor], count })
            Reflect.set(window, '__metricPointDraws', draws)
          }
          return drawArrays(mode, _first, count)
        }
      }
      return context
    } as typeof originalGetContext
  })
  await page.route('https://*.tile.openstreetmap.org/**', (route) => route.abort())
  await page.setViewportSize({ width: 1100, height: 850 })
  const payload = encodeURIComponent(
    JSON.stringify({ componentName: 'GnssDeviation', windowId: 'gnss-deviation', title: 'GNSS' }),
  )
  await page.goto(`/#card/${payload}`)
  await expect(page.locator('.deviation-container')).toBeVisible()
  await page.evaluate(async (source) => {
    const { useNmea } = await import('/src/composables/gnss/useNmea.ts')
    const store = useNmea()
    if (typeof source === 'string') {
      store.processRawData(`${source}\n`)
    } else if (source) {
      const rows = Array.from(
        { length: 4 },
        (_, index) =>
          `2024/04/26 03:00:0${index}.000 ${(39.98 + index * 0.00001).toFixed(9)} ${(116.47 + index * 0.00001).toFixed(9)} 60.000 1 18`,
      )
      store.processRtkLibPosData(`${rows.join('\n')}\n`)
    }
    Reflect.set(window, '__globalTrackBeforeComparison', {
      deviation: store.deviationPoints.value.map((point) => [...point]),
      map: store.mapTrackPoints.value.map((point) => [...point]),
      latitude: store.currentData.value.latitude,
      longitude: store.currentData.value.longitude,
    })
  }, mainTrackSource)
  await expect(page.locator('.comparison-panel')).toHaveCount(0)
  await expect(page.getByTestId('deviation-track-controls')).toHaveCount(0)
}

async function expectGlobalTrackUnchanged(page: Page): Promise<void> {
  const state = await page.evaluate(async () => {
    const { useNmea } = await import('/src/composables/gnss/useNmea.ts')
    const store = useNmea()
    return {
      before: Reflect.get(window, '__globalTrackBeforeComparison'),
      after: {
        deviation: store.deviationPoints.value.map((point) => [...point]),
        map: store.mapTrackPoints.value.map((point) => [...point]),
        latitude: store.currentData.value.latitude,
        longitude: store.currentData.value.longitude,
      },
    }
  })
  expect(state.after).toEqual(state.before)
}

test('opens reference tracks in a dedicated desktop dialog and keeps the track on cancel', async ({
  page,
}) => {
  await openDeviation(page)
  const picked = 'D:\\GNSS 数据\\参考轨迹\\reference.pos'
  await page.evaluate(
    ({ picked, text }) => {
      const requests: Parameters<Window['electronAPI']['openFileDialog']>[0][] = []
      const reads: { channel: string; file: string }[] = []
      Reflect.set(window, '__referenceDialogCalls', { requests, reads })
      Reflect.set(window, 'electronAPI', {
        ...window.electronAPI,
        openFileDialog: async (request: (typeof requests)[number]) => {
          requests.push(request)
          return requests.length === 1 ? [picked] : null
        },
      })
      const existing = window.ipcRenderer
      Reflect.set(window, 'ipcRenderer', {
        ...existing,
        invoke: async (channel: string, file: string) => {
          if (channel !== 'read-file-utf8') return existing?.invoke(channel, file)
          reads.push({ channel, file })
          return text
        },
      })
    },
    { picked, text: posTrack() },
  )

  const opener = page.getByTestId('load-reference-track')
  const calls = () => page.evaluate(() => Reflect.get(window, '__referenceDialogCalls'))
  await opener.click()
  const manager = page.getByTestId('reference-track-manager')
  await expect(manager).toBeVisible()
  await page.getByTestId('add-reference-track').click()
  await expect(opener).toHaveAttribute('title', 'reference.pos · RTKLIB POS · 3')
  await expect(page.getByTestId('show-track-difference')).toBeEnabled()

  await page.getByTestId('add-reference-track').click()
  await expect.poll(async () => (await calls()).requests.length).toBe(2)
  await expect(opener).toBeEnabled()
  await expect(opener).toHaveAttribute('title', 'reference.pos · RTKLIB POS · 3')
  const dialogRequest = {
    scope: 'gnss-deviation-reference',
    multi: true,
    filters: [
      { name: 'GNSS track files', extensions: ['nmea', 'pos', 'csv', 'txt', 'log'] },
      { name: 'All files', extensions: ['*'] },
    ],
  }
  expect(await calls()).toEqual({
    requests: [dialogRequest, dialogRequest],
    reads: [{ channel: 'read-file-utf8', file: picked }],
  })
  await expectGlobalTrackUnchanged(page)
})

test('loads up to four references across selections and switches the active difference', async ({
  page,
}) => {
  await openDeviation(page)
  const input = page.getByTestId('reference-track-input')
  const opener = page.getByTestId('load-reference-track')
  const files = (slots: number[]) =>
    slots.map((slot) => ({
      name: `reference-${slot}.pos`,
      mimeType: 'text/plain',
      buffer: Buffer.from(referencePosTrack(slot)),
    }))

  await input.setInputFiles(files([1, 2]))
  await expect(page.getByTestId('show-track-reference')).toBeVisible()
  await expect(page.getByTestId('show-track-reference2')).toBeVisible()
  await expect(page.getByTestId('show-track-reference3')).toHaveCount(0)
  await expect(opener).toBeEnabled()

  await input.setInputFiles(files([3, 4, 5]))
  await expect(page.getByTestId('show-track-reference3')).toBeVisible()
  await expect(page.getByTestId('show-track-reference4')).toBeVisible()
  await expect(page.getByTestId('show-track-reference5')).toHaveCount(0)
  await expect(page.locator('.el-message--warning')).toContainText(
    'Up to 4 reference tracks are supported',
  )
  await expect(opener).toBeEnabled()

  const reference2 = page.getByTestId('show-track-reference2')
  await reference2.click()
  await expect(reference2).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByTestId('show-track-reference')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('show-track-reference3')).toHaveAttribute('aria-pressed', 'true')
  await reference2.click()
  await expect(reference2).toHaveAttribute('aria-pressed', 'true')

  await page.getByRole('button', { name: 'Show or hide position status' }).click()
  const stats = page.getByTestId('comparison-stats-select')
  await expect(stats).toContainText('Main − Ref3')
  await stats.click()
  for (const label of ['Main', 'Ref', 'Ref2', 'Ref3', 'Ref4', 'Main − Ref3']) {
    await expect(page.getByRole('option', { name: label, exact: true })).toBeVisible()
  }
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Close position status information' }).click()

  await page.getByTestId('difference-reference-select').click()
  await page.getByRole('option', { name: 'Ref2', exact: true }).click()
  const difference = page.getByTestId('show-track-difference')
  await expect(difference).toHaveText('Main − Ref2')
  await difference.click()
  await expect(difference).toHaveAttribute('aria-pressed', 'true')

  await page.locator('.view-switch').click()
  await page.getByRole('option', { name: 'Position', exact: true }).click()
  await page.getByTestId('show-horizontal-error').click()
  await expect(page.locator('.position-chart-grid .metric-chart:visible')).toHaveCount(1)
  await expect(page.locator('.position-chart-grid .metric-heading:visible')).toContainText(
    '2D horizontal error',
  )

  await page.getByRole('button', { name: 'Clear reference track', exact: true }).click()
  await expect(page.getByTestId('deviation-track-controls')).toHaveCount(0)
  await expect(page.getByTestId('difference-reference-select')).toHaveCount(0)
  await expect(opener).toBeEnabled()
  await expectGlobalTrackUnchanged(page)
})

test('manages references in a non-modal popover without renumbering the remaining slots', async ({
  page,
}) => {
  await openDeviation(page)
  const input = page.getByTestId('reference-track-input')
  const file = (slot: number) => ({
    name: `reference-${slot}.pos`,
    mimeType: 'text/plain',
    buffer: Buffer.from(referencePosTrack(slot)),
  })
  await input.setInputFiles([1, 2, 3, 4].map(file))

  await page.getByTestId('load-reference-track').click()
  const manager = page.getByTestId('reference-track-manager')
  await expect(manager).toBeVisible()
  await expect(manager.locator('.reference-manager-row')).toHaveCount(4)
  await expect(page.locator('.el-overlay:visible')).toHaveCount(0)
  await expect(page.getByTestId('add-reference-track')).toBeDisabled()
  await expect(page.getByTestId('add-reference-track')).toHaveText('Add')
  await expect(page.getByTestId('clear-all-references')).toHaveText('Clear all')
  const titleBox = await manager.locator('.reference-manager-title').boundingBox()
  const countBox = await manager.locator('.reference-manager-count').boundingBox()
  expect(
    Math.abs(titleBox!.y + titleBox!.height / 2 - (countBox!.y + countBox!.height / 2)),
  ).toBeLessThanOrEqual(1)
  for (const testId of ['add-reference-track', 'clear-all-references']) {
    const iconGap = await page.getByTestId(testId).evaluate((button) => {
      const icon = button.querySelector('.el-icon')
      const label = button.querySelector(':scope > span')
      if (!icon || !label) return null
      return label.getBoundingClientRect().left - icon.getBoundingClientRect().right
    })
    expect(iconGap).not.toBeNull()
    expect(iconGap!).toBeGreaterThanOrEqual(4)
  }
  const switchBox = await page.getByTestId('reference-visibility-reference').boundingBox()
  const fileNameBox = await page
    .locator('[data-testid="reference-manager-row-reference"] .reference-manager-file')
    .boundingBox()
  expect(fileNameBox!.x - (switchBox!.x + switchBox!.width)).toBeGreaterThanOrEqual(4)

  const visibility2 = page.getByTestId('reference-visibility-reference2')
  await visibility2.click()
  await expect(visibility2.getByRole('switch')).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByTestId('show-track-reference2')).toHaveAttribute('aria-pressed', 'false')

  await page.getByTestId('select-reference-reference4').click()
  await expect(page.getByTestId('show-track-difference')).toHaveText('Main − Ref4')
  await page.getByTestId('remove-reference-reference2').click()
  await expect(manager.locator('.reference-manager-row')).toHaveCount(3)
  await expect(page.getByTestId('reference-manager-row-reference2')).toHaveCount(0)
  await expect(page.getByTestId('reference-manager-row-reference3')).toContainText(
    'reference-3.pos',
  )
  await expect(page.getByTestId('reference-manager-row-reference4')).toContainText(
    'reference-4.pos',
  )
  await expect(page.getByTestId('add-reference-track')).toBeEnabled()

  await input.setInputFiles([file(5)])
  await expect(page.getByTestId('reference-manager-row-reference2')).toContainText(
    'reference-5.pos',
  )
  await expect(page.getByTestId('show-track-difference')).toHaveText('Main − Ref2')
  await expect(manager.locator('.reference-manager-row')).toHaveCount(4)

  await page.getByTestId('select-reference-reference3').click()
  const visibility3 = page.getByTestId('reference-visibility-reference3')
  await visibility3.click()
  await expect(visibility3.getByRole('switch')).toHaveAttribute('aria-checked', 'false')
  const [picker] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByTestId('replace-reference-reference3').click(),
  ])
  expect(picker.isMultiple()).toBe(false)
  await picker.setFiles(file(6))
  await expect(page.getByTestId('reference-manager-row-reference3')).toContainText(
    'reference-6.pos',
  )
  await expect(visibility3.getByRole('switch')).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByTestId('select-reference-reference3')).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(page.getByTestId('show-track-difference')).toHaveText('Main − Ref3')

  await expect(manager).toBeVisible()
  await page.getByTestId('remove-reference-reference3').click()
  await expect(manager.locator('.reference-manager-row')).toHaveCount(3)
  await expect(page.getByTestId('select-reference-reference')).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(page.getByTestId('show-track-difference')).toHaveText('Main − Ref')

  if (!(await manager.isVisible())) await page.getByTestId('load-reference-track').click()
  await page.setViewportSize({ width: 360, height: 700 })
  await expect(manager).toBeVisible()
  const managerBounds = (await manager.boundingBox())!
  expect(managerBounds.x).toBeGreaterThanOrEqual(0)
  expect(managerBounds.x + managerBounds.width).toBeLessThanOrEqual(360)
  const narrowSwitchBox = await page.getByTestId('reference-visibility-reference').boundingBox()
  const narrowFileNameBox = await page
    .locator('[data-testid="reference-manager-row-reference"] .reference-manager-file')
    .boundingBox()
  expect(
    narrowFileNameBox!.x - (narrowSwitchBox!.x + narrowSwitchBox!.width),
  ).toBeGreaterThanOrEqual(2)

  if (!(await page.getByTestId('clear-all-references').isVisible())) {
    await page.getByTestId('load-reference-track').click()
  }
  await page.getByTestId('clear-all-references').click()
  await expect(page.getByTestId('deviation-track-controls')).toHaveCount(0)
  await expect(page.getByTestId('load-reference-track')).toBeEnabled()
  await expectGlobalTrackUnchanged(page)
})

test('renames reference tracks across the manager and comparison controls', async ({ page }) => {
  await openDeviation(page)
  const input = page.getByTestId('reference-track-input')
  const file = (slot: number) => ({
    name: `reference-${slot}.pos`,
    mimeType: 'text/plain',
    buffer: Buffer.from(referencePosTrack(slot)),
  })
  await input.setInputFiles([1, 2].map(file))

  await page.getByTestId('load-reference-track').click()
  const manager = page.getByTestId('reference-track-manager')
  await expect(manager).toBeVisible()

  await page.getByTestId('rename-reference-reference2').click()
  const editor = page.getByTestId('rename-reference-input-reference2')
  await expect(editor).toHaveValue('Ref2')
  await expect(editor).toBeFocused()
  await editor.fill('Base Station')
  await page.getByTestId('save-reference-name-reference2').click()
  await expect(page.getByTestId('rename-reference-reference2')).toContainText('Base Station')
  await expect(page.getByTestId('rename-reference-reference2')).toHaveAttribute(
    'aria-label',
    'Rename Base Station',
  )

  await page.getByTestId('select-reference-reference2').click()
  await expect(page.getByTestId('show-track-reference2')).toHaveText('Base Station')
  await expect(page.getByTestId('show-track-difference')).toHaveText('Main − Base Station')
  await expect(page.getByTestId('difference-reference-select')).toContainText('Base Station')

  await page.getByTestId('rename-reference-reference').click()
  const cancelEditor = page.getByTestId('rename-reference-input-reference')
  await expect(cancelEditor).toHaveValue('Ref')
  await cancelEditor.fill('Temporary')
  await cancelEditor.press('Escape')
  await expect(page.getByTestId('rename-reference-reference')).not.toContainText('Temporary')

  await page.getByTestId('rename-reference-reference2').click()
  const clearEditor = page.getByTestId('rename-reference-input-reference2')
  await clearEditor.fill('   ')
  await clearEditor.press('Enter')
  await expect(page.getByTestId('rename-reference-reference2')).toContainText('Ref2')
  await expect(page.getByTestId('show-track-reference2')).toHaveText('Ref2')
  await expect(page.getByTestId('show-track-difference')).toHaveText('Main − Ref2')

  await page.mouse.click(10, 400)
  await expect(manager).toBeHidden()
  await expectGlobalTrackUnchanged(page)
})

test('keeps the reference ENU origin after removing the first reference without a main track', async ({
  page,
}) => {
  await openDeviation(page, false)
  const input = page.getByTestId('reference-track-input')
  await input.setInputFiles(
    [1, 2].map((slot) => ({
      name: `reference-${slot}.pos`,
      mimeType: 'text/plain',
      buffer: Buffer.from(referencePosTrack(slot)),
    })),
  )
  await expect(page.getByTestId('show-track-difference')).toHaveCount(0)
  await expect(page.getByTestId('difference-reference-select')).toHaveCount(0)
  await expect(page.locator('.comparison-match-info')).toHaveCount(0)

  await page.getByTestId('load-reference-track').click()
  await expect(
    page.getByTestId('reference-track-manager').locator('.reference-manager-row'),
  ).toHaveCount(2)
  await page.getByTestId('select-reference-reference2').click()
  await page.getByTestId('load-reference-track').click()
  await page.locator('.view-switch').click()
  await page.getByRole('option', { name: 'Position', exact: true }).click()
  const chart = page.locator('.position-chart-grid .metric-chart').first()
  const readReferenceTrack = async () =>
    chart.evaluate((element) => {
      const component = Reflect.get(element, '__vueParentComponent')
      const props = Reflect.get(Reflect.get(component, 'vnode'), 'props')
      const setup = Reflect.get(component, 'setupState')
      const points = Reflect.get(setup, 'orderedReferencePoints') as Array<{
        value: number | null
      }>
      return {
        label: Reflect.get(props, 'referenceLabel') as string,
        values: points.map((point) => point.value),
      }
    })
  const before = await readReferenceTrack()
  expect(before.label).toBe('Reference track 2')
  expect(before.values).toHaveLength(3)

  await page.getByTestId('load-reference-track').click()
  await page.getByTestId('remove-reference-reference').click()
  await expect(
    page.getByTestId('reference-track-manager').locator('.reference-manager-row'),
  ).toHaveCount(1)
  await page.getByTestId('load-reference-track').click()
  const after = await readReferenceTrack()
  expect(after.label).toBe('Reference track 2')
  expect(after.values).toEqual(before.values)
})

test('keeps the current track as main and loads only a reference for Main minus Reference', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await openDeviation(page)
  const opener = page.getByTestId('load-reference-track')
  const manager = page.getByTestId('reference-track-manager')
  await opener.click()
  await expect(manager).toBeVisible()
  const [picker] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByTestId('add-reference-track').click(),
  ])
  await picker.setFiles({
    name: 'track-reference.nmea',
    mimeType: 'text/plain',
    buffer: Buffer.from(nmeaTrack()),
  })
  await expect(opener).toHaveAttribute('title', 'track-reference.nmea · NMEA · 3')
  await expect(opener).toBeEnabled()
  await page.mouse.click(10, 400)
  await expect(manager).toBeHidden()
  await expect(page.getByTestId('comparison-track-a-input')).toHaveCount(0)
  await expect(page.getByTestId('comparison-canvas')).toBeVisible()
  await expect(page.locator('.comparison-panel')).toHaveCount(0)
  const header = page.locator('.control-panel')
  const toolbar = header.getByTestId('deviation-track-controls')
  const canvas = page.getByTestId('comparison-canvas')
  await expect(toolbar).toBeVisible()
  await expect(page.getByTestId('comparison-match-info')).toHaveCount(0)
  await expect(page.getByTestId('show-track-main')).toHaveText('Main')
  await expect(page.getByTestId('show-track-reference')).toHaveText('Ref')
  await expect(toolbar.getByTestId('comparison-stats-select')).toHaveCount(0)
  await page.getByRole('button', { name: 'Show or hide position status' }).click()
  const card = page.getByRole('region', { name: 'Position status' })
  const statsSelect = card.getByTestId('comparison-stats-select')
  await expect(statsSelect).toContainText('Main − Ref')
  // POS gives ellipsoid height 60 m. GGA provides 61 m MSL plus 46.9 m separation.
  await expect(card.locator('.status-card-metrics')).toContainText('U -47.900 m')
  await expect(card.locator('.status-card-metrics')).toContainText('U 47.900 m')
  const plotBounds = (await canvas.boundingBox())!
  const sliderBounds = (await header.locator('.point-size-control').boundingBox())!
  const toolbarBounds = (await toolbar.boundingBox())!
  const cardBounds = (await card.boundingBox())!
  expect(toolbarBounds.x).toBeGreaterThan(sliderBounds.x + sliderBounds.width)
  expect(toolbarBounds.y + toolbarBounds.height / 2).toBeCloseTo(
    sliderBounds.y + sliderBounds.height / 2,
    0,
  )
  expect(toolbarBounds.y + toolbarBounds.height).toBeLessThanOrEqual(plotBounds.y)
  expect(cardBounds.y - plotBounds.y).toBe(10)
  expect(plotBounds.x + plotBounds.width - cardBounds.x - cardBounds.width).toBe(52)
  await expect(page.locator('.tracking-switch')).not.toHaveClass(/is-disabled/)
  await expect(page.locator('.reference-track-notification')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Map', exact: true })).toBeDisabled()

  const selectedButtons = page.locator('.right-buttons .panel-icon-action--active')
  await expect(selectedButtons).toHaveCount(2)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    const alpha = await card.evaluate((element) => {
      const context = document.createElement('canvas').getContext('2d')!
      context.fillStyle = getComputedStyle(element).backgroundColor
      context.fillRect(0, 0, 1, 1)
      return context.getImageData(0, 0, 1, 1).data[3] / 255
    })
    expect(alpha).toBeCloseTo(0.76, 2)
    await expect(card).toHaveCSS('opacity', '1')
    const { blue, border } = await page.evaluate(() => {
      const probe = document.createElement('span')
      probe.style.color = 'var(--el-color-primary)'
      probe.style.borderColor = 'color-mix(in srgb, var(--el-color-primary) 38%, var(--app-border))'
      document.body.append(probe)
      const style = getComputedStyle(probe)
      const expected = { blue: style.color, border: style.borderTopColor }
      probe.remove()
      return expected
    })
    for (const button of await selectedButtons.all()) {
      await expect(button).toHaveCSS('color', blue)
      await expect(button).toHaveCSS('border-top-color', border)
    }
  }
  await page.emulateMedia({ colorScheme: 'light' })

  await expect
    .poll(() =>
      page.evaluate(() => (Reflect.get(window, '__comparisonDrawCounts') ?? []).slice(-12)),
    )
    .toContain(4)
  await expect
    .poll(() =>
      page.evaluate(() =>
        (Reflect.get(window, '__comparisonVertexColors') as number[][])
          .slice(-3)
          .map((color) => color.map((value) => Number(value.toFixed(4)))),
      ),
    )
    .toEqual([
      [0, 0.502, 0, 1],
      [0, 0.251, 0.502, 0.9],
      [0.9608, 0.4235, 0.4235, 0.95],
    ])

  await page.getByTestId('show-track-difference').click()
  await expect
    .poll(() =>
      page.evaluate(() => (Reflect.get(window, '__comparisonDrawCounts') ?? []).slice(-12)),
    )
    .toContain(3)
  await statsSelect.click()
  await page.getByRole('option', { name: 'Ref', exact: true }).click()
  await expect(statsSelect).toHaveAttribute('title', 'Reference track')
  await expect(card.locator('.status-card-indicator')).toHaveCSS(
    'background-color',
    'rgb(0, 64, 128)',
  )
  if ((await page.locator('.tracking-switch').getAttribute('aria-pressed')) === 'true') {
    await page.locator('.tracking-switch').click()
  }
  const qualitySelect = page.getByTestId('quality-track-select')
  await expect(qualitySelect).toBeVisible()
  await qualitySelect.click()
  const qualityMenu = await qualitySelect.getByRole('combobox').getAttribute('aria-controls')
  await page
    .locator(`[id="${qualityMenu}"]`)
    .getByRole('option', { name: 'Ref', exact: true })
    .click()
  await expect(page.getByTestId('deviation-bottom-status')).toContainText('N = 3')
  await qualitySelect.click()
  await page
    .locator(`[id="${qualityMenu}"]`)
    .getByRole('option', { name: 'Main', exact: true })
    .click()
  await expect(page.getByTestId('deviation-bottom-status')).toContainText('N = 4')
  await expect(card.locator('.status-card-indicator')).toHaveCSS(
    'background-color',
    'rgb(0, 64, 128)',
  )
  await expectGlobalTrackUnchanged(page)

  await page.setViewportSize({ width: 440, height: 360 })
  await expect(card).toHaveClass(/is-compact/)
  const narrowToolbar = (await toolbar.boundingBox())!
  const narrowPlot = (await canvas.boundingBox())!
  const narrowCard = (await card.boundingBox())!
  expect(narrowToolbar.y + narrowToolbar.height).toBeLessThanOrEqual(narrowPlot.y)
  expect(narrowCard.y - narrowPlot.y).toBe(10)
  await expect(statsSelect).toBeVisible()
  await statsSelect.click()
  await page.getByRole('option', { name: 'Main − Ref', exact: true }).click()
  await expect(statsSelect).toContainText('Main − Ref')

  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(page.getByTestId('deviation-track-controls')).toHaveCount(0)
  await expect(page.locator('canvas.chart')).toBeVisible()
  await expect(page.getByTestId('load-reference-track')).toHaveAttribute(
    'title',
    'Load reference track',
  )
  await expectGlobalTrackUnchanged(page)
})

test('reports invalid references and non-overlapping epochs without changing the main track', async ({
  page,
}) => {
  await openDeviation(page)
  await page.getByTestId('reference-track-input').setInputFiles({
    name: 'no-positions.nmea',
    mimeType: 'text/plain',
    buffer: Buffer.from(nmea('GPGSV,1,1,01,01,40,083,42')),
  })
  await expect(page.locator('.el-message--warning')).toContainText(
    'No valid GGA, RMC or RTKLIB POS positioning epochs',
  )
  await expect(page.getByTestId('deviation-track-controls')).toHaveCount(0)

  await page.getByTestId('reference-track-input').setInputFiles({
    name: 'other-year.pos',
    mimeType: 'text/plain',
    buffer: Buffer.from(posTrack(2025)),
  })
  await expect(page.getByTestId('comparison-match-info')).toHaveText('No matches')
  await expect(page.getByTestId('comparison-match-info')).toHaveAttribute(
    'title',
    'No matching epochs (±25 ms). Check the tracks’ time ranges.',
  )
  await expect(page.getByTestId('show-track-difference')).toBeDisabled()
  await expectGlobalTrackUnchanged(page)
})

test('pairs a reference loaded before the main track when current data arrives', async ({
  page,
}) => {
  await openDeviation(page, false)
  await page.getByTestId('reference-track-input').setInputFiles({
    name: 'reference.pos',
    mimeType: 'text/plain',
    buffer: Buffer.from(posTrack()),
  })
  await expect(page.locator('.comparison-match-info')).toHaveCount(0)
  await expect(page.getByTestId('show-track-difference')).toHaveCount(0)
  await page.getByRole('button', { name: 'Show or hide position status' }).click()
  const statsSelect = page
    .getByTestId('deviation-status-card')
    .getByTestId('comparison-stats-select')
  await expect(statsSelect).toContainText('Ref')
  await page.evaluate(async (text) => {
    const { useNmea } = await import('/src/composables/gnss/useNmea.ts')
    useNmea().processRtkLibPosData(`${text}\n`)
  }, mainTrack())
  await expect(page.getByTestId('comparison-match-info')).toHaveCount(0)
  await expect(page.getByTestId('show-track-difference')).toBeVisible()
  await expect(statsSelect).toContainText('Main − Ref')
  await expect
    .poll(() =>
      page.evaluate(() => (Reflect.get(window, '__comparisonDrawCounts') ?? []).slice(-2)),
    )
    .toEqual([4, 3])
})

test('shows complete reference-only position and speed views without a main track', async ({
  page,
}) => {
  await openDeviation(page, false)
  await page.getByTestId('reference-track-input').setInputFiles({
    name: 'reference-only.pos',
    mimeType: 'text/plain',
    buffer: Buffer.from(posTrack()),
  })
  await expect(page.locator('.comparison-match-info')).toHaveCount(0)
  await expect(page.getByTestId('show-track-difference')).toHaveCount(0)
  await expect(page.locator('.tracking-switch')).toHaveAttribute('aria-pressed', 'false')

  const timeline = page.locator('.file-timeline')
  const slider = timeline.locator('.timeline-slider')
  const epoch = timeline.locator('.timeline-epoch')
  const comparisonCanvas = page.getByTestId('comparison-canvas')
  await expect(epoch).toHaveText('3 / 3')
  await slider.focus()
  await slider.press('Home')
  await expect(epoch).toHaveText('1 / 3')
  await expect(comparisonCanvas).toHaveAttribute(
    'data-current-time-ms',
    String(Date.UTC(2024, 3, 26, 3)),
  )
  await timeline.getByTitle('Next epoch', { exact: true }).click()
  await expect(epoch).toHaveText('2 / 3')
  await expect(comparisonCanvas).toHaveAttribute(
    'data-current-time-ms',
    String(Date.UTC(2024, 3, 26, 3, 0, 1)),
  )
  await timeline.getByTitle('Play', { exact: true }).click()
  await expect(epoch).toHaveText('3 / 3')

  await page.locator('.view-switch').click()
  await page.getByRole('option', { name: 'Position', exact: true }).click()
  await expect(page.locator('.position-chart-grid .metric-reference-label')).toHaveCount(0)
  await expect
    .poll(() =>
      page.locator('.position-chart-grid .metric-plot').evaluateAll(() => {
        const draws = (Reflect.get(window, '__metricPointDraws') ?? []) as Array<{
          color: number[]
          count: number
        }>
        return [0, 1, 2].map(
          () =>
            draws
              .filter(
                (draw) =>
                  draw.color[0] < 0.1 &&
                  draw.color[1] > 0.2 &&
                  draw.color[1] < 0.3 &&
                  draw.color[2] > 0.45 &&
                  draw.color[2] < 0.55,
              )
              .at(-1)?.count ?? 0,
        )
      }),
    )
    .toEqual([3, 3, 3])
  await expect(page.locator('.position-chart-grid .metric-x-scrollbar')).toHaveCount(0)

  await page.evaluate(() => Reflect.set(window, '__metricPointDraws', []))
  await page.locator('.view-switch').click()
  await page.getByRole('option', { name: 'Speed', exact: true }).click()
  await expect(page.locator('.speed-chart-container .metric-reference-label')).toHaveCount(0)
  await expect
    .poll(() =>
      page.evaluate(() => {
        const draws = (Reflect.get(window, '__metricPointDraws') ?? []) as Array<{
          color: number[]
          count: number
        }>
        return (
          draws
            .filter(
              (draw) =>
                draw.color[0] < 0.1 &&
                draw.color[1] > 0.2 &&
                draw.color[1] < 0.3 &&
                draw.color[2] > 0.45 &&
                draw.color[2] < 0.55,
            )
            .at(-1)?.count ?? 0
        )
      }),
    )
    .toBe(2)
  await expect(page.locator('.speed-chart-container .metric-x-scrollbar')).toHaveCount(0)
  await expectGlobalTrackUnchanged(page)
  await page.getByRole('button', { name: 'Clear reference track' }).click()
  await expect(timeline).toHaveCount(0)
})

test('aligns GPST playback with undated UTC epochs and draws matching current markers', async ({
  page,
}) => {
  await openDeviation(page, false)
  await page.getByTestId('reference-track-input').setInputFiles({
    name: 'reference-gga.nmea',
    mimeType: 'text/plain',
    buffer: Buffer.from(
      nmeaTrack()
        .split('\n')
        .filter((line) => line.startsWith('$GPGGA'))
        .join('\n'),
    ),
  })
  const timeline = page.locator('.file-timeline')
  await expect(timeline.locator('.timeline-epoch')).toHaveText('3 / 3')
  const gpst = [
    '% GPST latitude(deg) longitude(deg) height(m) Q ns',
    mainTrack().replace(/03:00:0([0-3])/g, (_, second) => `03:00:${17 + Number(second)}`),
  ].join('\n')
  await page.evaluate(async (source) => {
    const { useNmea } = await import('/src/composables/gnss/useNmea.ts')
    const { useFileTimeline } = await import('/src/composables/useFileTimeline.ts')
    const data = useNmea()
    data.processRtkLibPosData(`${source}\n`)
    useFileTimeline().attachTimeline(data.positionEpochHistory.value, {
      mode: 'loaded',
      applyEpoch: data.applyTimelineEpoch,
    })
  }, gpst)
  await expect(timeline.locator('.timeline-epoch')).toHaveText('4 / 4')
  await expect(page.getByTestId('comparison-match-info')).toHaveCount(0)

  await page.locator('.view-switch').click()
  await page.getByRole('option', { name: 'Position', exact: true }).click()
  const axis = page.locator('.position-chart-grid .metric-axis').first()
  await expect(axis).toBeVisible()
  await axis.evaluate((canvas: HTMLCanvasElement) => {
    const context = canvas.getContext('2d')!
    let marker: Record<string, number | string | boolean> | undefined
    const clear = context.clearRect.bind(context)
    context.clearRect = (...args) => {
      Reflect.set(canvas, '__playbackMarkers', [])
      marker = undefined
      clear(...args)
    }
    const arc = context.arc.bind(context)
    context.arc = (...args) => {
      const markers = Reflect.get(canvas, '__playbackMarkers') ?? []
      marker = { x: args[0], radius: args[2], color: String(context.fillStyle), filled: false }
      markers.push(marker)
      Reflect.set(canvas, '__playbackMarkers', markers)
      arc(...args)
    }
    const fill = context.fill.bind(context)
    context.fill = (...args: unknown[]) => {
      if (marker) marker.filled = true
      Reflect.apply(fill, context, args)
    }
    const stroke = context.stroke.bind(context)
    context.stroke = (...args: unknown[]) => {
      if (marker) {
        marker.outline = String(context.strokeStyle)
        marker.shadowBlur = context.shadowBlur
        marker = undefined
      }
      Reflect.apply(stroke, context, args)
    }
  })
  const markers = () =>
    axis.evaluate(
      (canvas) =>
        Reflect.get(canvas, '__playbackMarkers') as Array<{
          x: number
          radius: number
          color: string
          filled: boolean
          outline: string
          shadowBlur: number
        }>,
    )

  const slider = timeline.locator('.timeline-slider')
  await slider.focus()
  await slider.press('Home')
  await expect(page.getByTestId('comparison-canvas')).toHaveAttribute(
    'data-current-time-ms',
    String(Date.UTC(2024, 3, 26, 2, 59, 59)),
  )
  await expect.poll(async () => (await markers())?.map(({ radius }) => radius)).toEqual([8])

  await timeline.getByTitle('Next epoch', { exact: true }).click()
  await expect.poll(async () => (await markers())?.map(({ radius }) => radius)).toEqual([8, 8])
  const first = await markers()
  expect(first[1].color).toBe('#004080')
  expect(first[1].x).toBeCloseTo(first[0].x)
  for (const marker of first) {
    expect(marker.filled).toBe(true)
    expect(marker.outline).toBe('#ffffff')
    expect(marker.shadowBlur).toBeGreaterThan(0)
  }

  await timeline.getByTitle('Next epoch', { exact: true }).click()
  await expect
    .poll(async () => {
      const latest = await markers()
      return latest.length === 2 && latest.every((marker, index) => marker.x > first[index].x)
    })
    .toBe(true)
  await page.getByRole('button', { name: 'Clear reference track' }).click()
  await expect(timeline.locator('.timeline-epoch')).toHaveText('3 / 4')
})

test('shades only the exterior of the current track marker outline', async ({ page }) => {
  await page.goto('/')
  const samples = await page.evaluate(async () => {
    const { drawCurrentTrackMarker } =
      await import('/src/components/windows/gnss/drawCurrentTrackMarker.ts')
    const center = 24
    const radius = 8
    const color = '#40a8ee'
    return [1, 2].map((pixelRatio) => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 48 * pixelRatio
      const context = canvas.getContext('2d', { willReadFrequently: true })!
      context.scale(pixelRatio, pixelRatio)
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, 48, 48)
      drawCurrentTrackMarker(context, center, center, radius, color, pixelRatio)

      const sample = (distance: number) =>
        Array.from(
          context.getImageData((center + distance) * pixelRatio, center * pixelRatio, 1, 1).data,
        )
      return {
        fillNearOutline: sample(radius - 3),
        outline: sample(radius),
        outside: sample(radius + 2),
      }
    })
  })

  for (const marker of samples) {
    expect(marker.fillNearOutline).toEqual([64, 168, 238, 255])
    expect(marker.outline).toEqual([255, 255, 255, 255])
    expect(marker.outside[0]).toBeLessThan(250)
  }
})

test('overlays reference ENU and derived speed on the metric views', async ({ page }) => {
  await openDeviation(page)
  await page.getByTestId('reference-track-input').setInputFiles({
    name: 'reference.pos',
    mimeType: 'text/plain',
    buffer: Buffer.from(posTrack()),
  })
  await expect(page.getByTestId('comparison-match-info')).toHaveCount(0)
  await page.locator('.view-switch').click()
  await page.getByRole('option', { name: 'Position', exact: true }).click()
  await expect(page.locator('.position-chart-grid .metric-reference-label')).toHaveCount(0)
  await expect(page.locator('.position-chart-grid .metric-heading').first()).toHaveText('East (E)m')
  await expect(
    page.locator('.position-chart-grid .metric-heading').first().locator(':scope > i'),
  ).toHaveCount(1)
  await expect(page.locator('.tracking-switch')).not.toHaveClass(/is-disabled/)
  await expect
    .poll(() =>
      page.locator('.position-chart-grid .metric-plot').evaluateAll(() => {
        const draws = (Reflect.get(window, '__metricPointDraws') ?? []) as Array<{
          color: number[]
          count: number
        }>
        return [0, 1, 2].map(
          () =>
            draws
              .filter(
                (draw) =>
                  draw.color[0] < 0.1 &&
                  draw.color[1] > 0.2 &&
                  draw.color[1] < 0.3 &&
                  draw.color[2] > 0.45 &&
                  draw.color[2] < 0.55,
              )
              .at(-1)?.count ?? 0,
        )
      }),
    )
    .toEqual([3, 3, 3])
  await expect
    .poll(() =>
      page.evaluate(() => {
        const draws = (Reflect.get(window, '__metricPointDraws') ?? []) as Array<{
          color: number[]
          count: number
        }>
        return (
          draws
            .filter(
              (draw) =>
                draw.color[0] < 0.1 &&
                draw.color[1] > 0.45 &&
                draw.color[1] < 0.55 &&
                draw.color[2] < 0.1,
            )
            .at(-1)?.count ?? 0
        )
      }),
    )
    .toBe(4)
  await expect
    .poll(() =>
      page
        .locator('.position-chart-grid .metric-axis')
        .last()
        .evaluate((canvas) => {
          const ticks = (Reflect.get(canvas, '__yTicks') ?? []) as number[]
          return Math.max(...ticks)
        }),
    )
    .toBeGreaterThanOrEqual(1)

  await page.evaluate(() => Reflect.set(window, '__metricPointDraws', []))
  await page.locator('.view-switch').click()
  await page.getByRole('option', { name: 'Speed', exact: true }).click()
  await expect(page.locator('.speed-chart-container .metric-reference-label')).toHaveCount(0)
  await expect
    .poll(() =>
      page.evaluate(() => {
        const draws = (Reflect.get(window, '__metricPointDraws') ?? []) as Array<{
          color: number[]
          count: number
        }>
        return (
          draws
            .filter(
              (draw) =>
                draw.color[0] < 0.1 &&
                draw.color[1] > 0.2 &&
                draw.color[1] < 0.3 &&
                draw.color[2] > 0.45 &&
                draw.color[2] < 0.55,
            )
            .at(-1)?.count ?? 0
        )
      }),
    )
    .toBe(2)
  await expect
    .poll(() =>
      page.locator('.speed-chart-container .metric-axis').evaluate((canvas) => {
        const ticks = (Reflect.get(canvas, '__yTicks') ?? []) as number[]
        return Math.max(...ticks)
      }),
    )
    .toBeGreaterThan(0)
  await expectGlobalTrackUnchanged(page)
})

test('exits the difference view without toggling the clicked Main or Ref track', async ({
  page,
}) => {
  await openDeviation(page)
  await page.getByTestId('reference-track-input').setInputFiles({
    name: 'reference.pos',
    mimeType: 'text/plain',
    buffer: Buffer.from(posTrack()),
  })
  const main = page.getByTestId('show-track-main')
  const reference = page.getByTestId('show-track-reference')
  const difference = page.getByTestId('show-track-difference')
  const quality = page.getByTestId('quality-track-select')
  await expect(difference).toBeEnabled()
  const setVisible = async (button: ReturnType<Page['getByTestId']>, visible: boolean) => {
    if ((await button.getAttribute('aria-pressed')) !== String(visible)) await button.click()
    await expect(button).toHaveAttribute('aria-pressed', String(visible))
  }

  for (const [showMain, showRef] of [
    [true, true],
    [true, false],
    [false, true],
  ]) {
    await setVisible(main, showMain)
    await setVisible(reference, showRef)
    for (const exitButton of [main, reference]) {
      await difference.click()
      await expect(difference).toHaveAttribute('aria-pressed', 'true')
      for (const button of [main, reference]) {
        await expect(button).toBeEnabled()
        await expect(button).toHaveAttribute('aria-pressed', 'false')
        await expect(button).toHaveAttribute(
          'title',
          `${button === main ? 'Main track' : 'Reference track'} · Exit Main − Ref and restore previous track visibility`,
        )
      }
      await expect(quality).toBeVisible()
      if (exitButton === main) await exitButton.click()
      else await exitButton.press('Enter')
      await expect(difference).toHaveAttribute('aria-pressed', 'false')
      await expect(main).toHaveAttribute('aria-pressed', String(showMain))
      await expect(reference).toHaveAttribute('aria-pressed', String(showRef))
      await expect(quality).toHaveCount(showMain && showRef ? 1 : 0)
    }
  }
})

test('renders Main minus Reference in position, speed, and 2D horizontal error views', async ({
  page,
}) => {
  await openDeviation(page)
  const referenceText = Array.from(
    { length: 3 },
    (_, index) =>
      `2024/04/26 03:00:0${index}.000 ${(39.98002 + index * 0.00001).toFixed(9)} ${(116.47002 + index * 0.00001).toFixed(9)} 61.000 1 18`,
  ).join('\n')
  await page.getByTestId('reference-track-input').setInputFiles({
    name: 'reference.pos',
    mimeType: 'text/plain',
    buffer: Buffer.from(referenceText),
  })
  await expect(page.getByTestId('comparison-match-info')).toHaveCount(0)

  const differenceToggle = page.getByTestId('show-track-difference')
  await differenceToggle.click()
  await expect(differenceToggle).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('show-track-main')).toBeEnabled()
  await expect(page.getByTestId('show-track-reference')).toBeEnabled()

  await page.locator('.view-switch').click()
  await page.getByRole('option', { name: 'Position', exact: true }).click()
  await expect(page.getByTestId('show-horizontal-error')).toBeVisible()
  await expect(page.getByTestId('show-horizontal-error')).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('.position-chart-grid .metric-chart:visible')).toHaveCount(3)

  await page.getByTestId('show-horizontal-error').click()
  await expect(page.getByTestId('show-horizontal-error')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.position-chart-grid .metric-chart:visible')).toHaveCount(1)
  await expect(page.locator('.position-chart-grid .metric-heading:visible')).toContainText(
    '2D horizontal error',
  )
  await expect
    .poll(() =>
      page.locator('.position-chart-grid .metric-axis:visible').evaluate((canvas) => {
        const ticks = (Reflect.get(canvas, '__yTicks') ?? []) as number[]
        return Math.max(...ticks)
      }),
    )
    .toBeGreaterThan(0)

  await page.getByTestId('show-track-reference').click()
  await expect(differenceToggle).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByTestId('show-horizontal-error')).toHaveCount(0)
  await expect(page.getByTestId('show-track-main')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('show-track-reference')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.position-chart-grid .metric-chart:visible')).toHaveCount(3)
  await differenceToggle.click()
  await expect(page.getByTestId('show-horizontal-error')).toHaveAttribute('aria-pressed', 'false')

  await page.locator('.view-switch').click()
  await page.getByRole('option', { name: 'Speed', exact: true }).click()
  await expect(page.locator('.speed-chart-container .metric-chart:visible')).toHaveCount(1)
  await expect(page.locator('.speed-chart-container .metric-heading:visible')).toContainText(
    'Ground speed',
  )

  await page.getByRole('button', { name: 'Show or hide position status' }).click()
  const qualitySelect = page.getByTestId('quality-track-select')
  await expect(qualitySelect).toBeVisible()
  await qualitySelect.click()
  await page.getByRole('option', { name: 'Ref', exact: true }).click()
  await expect(page.getByTestId('deviation-bottom-status')).toContainText('N = 3')
  await expect(page.getByTestId('deviation-bottom-status')).toHaveCSS(
    'background-color',
    'rgba(0, 0, 0, 0)',
  )

  await page.locator('.view-switch').click()
  await page.getByRole('option', { name: 'Deviation', exact: true }).click()
  await differenceToggle.click()
  await expect(differenceToggle).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByTestId('show-track-main')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('show-track-reference')).toHaveAttribute('aria-pressed', 'true')
})

test('pans the visible comparison canvas without losing the tracks', async ({ page }) => {
  await openDeviation(page)
  await page.getByTestId('reference-track-input').setInputFiles({
    name: 'reference.pos',
    mimeType: 'text/plain',
    buffer: Buffer.from(posTrack()),
  })
  await expect(page.getByTestId('comparison-match-info')).toHaveCount(0)
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, '__comparisonVisiblePixels') ?? 0))
    .toBeGreaterThan(0)
  expect(await page.locator('canvas.chart').evaluate((canvas) => canvas.clientWidth)).toBe(0)
  const beforeTransform = await page.evaluate(
    () => (Reflect.get(window, '__comparisonViewportTransform') ?? []) as number[],
  )

  const bounds = (await page.getByTestId('comparison-canvas').boundingBox())!
  const startX = bounds.x + bounds.width / 2
  const startY = bounds.y + bounds.height / 2
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(startX + 72, startY + 36, { steps: 8 })
  await page.mouse.up()

  await expect
    .poll(() =>
      page.evaluate(() =>
        (Reflect.get(window, '__comparisonViewportTransform') ?? []).every(Number.isFinite),
      ),
    )
    .toBe(true)
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, '__comparisonVisiblePixels') ?? 0))
    .toBeGreaterThan(0)
  const afterTransform = await page.evaluate(
    () => (Reflect.get(window, '__comparisonViewportTransform') ?? []) as number[],
  )
  expect(afterTransform[0]).toBeCloseTo(beforeTransform[0], 6)
  expect(afterTransform[4]).toBeCloseTo(beforeTransform[4], 6)
  expect(afterTransform[6]).not.toBe(beforeTransform[6])
  expect(afterTransform[7]).not.toBe(beforeTransform[7])
})

test('uses icon-only toolbar buttons without overflow at wide and narrow widths', async ({
  page,
}) => {
  await openDeviation(page)
  for (const width of [980, 760, 560, 360, 280, 240]) {
    await page.locator('.deviation-container').evaluate((element, nextWidth) => {
      ;(element as HTMLElement).style.width = `${nextWidth}px`
    }, width)
    await expect
      .poll(() =>
        page.locator('.controls').evaluate((element) => ({
          client: element.clientWidth,
          scroll: element.scrollWidth,
        })),
      )
      .toEqual({ client: width - (width > 800 ? 24 : 16), scroll: width - (width > 800 ? 24 : 16) })
    const layout = await page.locator('.controls').evaluate((element) => ({
      buttons: [...element.querySelectorAll('.right-buttons .control-btn')].map((button) => {
        const { width, height } = button.getBoundingClientRect()
        return { width, height, text: button.textContent?.trim() }
      }),
    }))
    expect(layout.buttons).toEqual(Array(4).fill({ width: 28, height: 28, text: '' }))
  }
  await expect(page.locator('.tracking-switch')).toBeHidden()
  await expect(page.getByTestId('load-reference-track').locator('.el-icon')).toBeVisible()
})

test('collapses comparison labels into colored swatches in narrow panels', async ({ page }) => {
  await openDeviation(page)
  await page.getByTestId('reference-track-input').setInputFiles(
    [1, 2].map((slot) => ({
      name: `reference-${slot}.pos`,
      mimeType: 'text/plain',
      buffer: Buffer.from(referencePosTrack(slot)),
    })),
  )
  await page.getByTestId('show-track-difference').click()
  const container = page.locator('.deviation-container')
  await container.evaluate((element) => {
    ;(element as HTMLElement).style.width = '700px'
  })
  const firstLabel = page.locator('.comparison-series-label').first()
  await expect(firstLabel).toBeHidden()
  const [viewBox, comparisonBox] = await Promise.all([
    page.locator('.view-controls').boundingBox(),
    page.getByTestId('deviation-track-controls').boundingBox(),
  ])
  expect(Math.abs(viewBox!.y - comparisonBox!.y)).toBeLessThan(4)

  for (const [key, label] of [
    ['main', 'Main track'],
    ['reference', 'Reference track'],
    ['reference2', 'Reference track 2'],
  ] as const) {
    const button = page.getByTestId(`show-track-${key}`)
    await expect(button).toHaveAttribute('aria-label', label)
    const colors = await button.evaluate((element) => {
      const swatch = element.querySelector<HTMLElement>('.comparison-series-swatch')!
      return {
        swatch: getComputedStyle(swatch).backgroundColor,
        text: getComputedStyle(element).color,
      }
    })
    expect(colors.swatch).not.toBe(colors.text)
  }
  await expect(page.getByTestId('show-track-main')).toHaveAttribute(
    'title',
    'Main track · Exit Main − Ref and restore previous track visibility',
  )

  await container.evaluate((element) => {
    ;(element as HTMLElement).style.width = '900px'
  })
  await expect(firstLabel).toBeVisible()
})

test('fits track controls in the header without covering the plot at narrow widths', async ({
  page,
}) => {
  await openDeviation(page)
  await page.getByTestId('reference-track-input').setInputFiles({
    name: 'reference.pos',
    mimeType: 'text/plain',
    buffer: Buffer.from(posTrack()),
  })
  const header = page.locator('.control-panel')
  const trackControls = header.getByTestId('deviation-track-controls')
  await trackControls.getByTestId('show-track-difference').click()
  await page.locator('.view-switch').click()
  await page.getByRole('option', { name: 'Position', exact: true }).click()
  await expect(trackControls.getByTestId('show-horizontal-error')).toBeVisible()
  await expect(trackControls.getByRole('button', { name: 'Clear reference track' })).toBeVisible()

  for (const width of [980, 760, 560, 440, 360, 280, 240]) {
    await page.locator('.deviation-container').evaluate((element, width) => {
      ;(element as HTMLElement).style.width = width + 'px'
    }, width)
    await expect
      .poll(() => header.evaluate((element) => element.scrollWidth - element.clientWidth))
      .toBe(0)
    const headerBox = (await header.boundingBox())!
    const tracksBox = (await trackControls.boundingBox())!
    const plotBox = (await page.locator('.position-chart-grid').boundingBox())!
    expect(tracksBox.x).toBeGreaterThanOrEqual(headerBox.x)
    expect(tracksBox.x + tracksBox.width).toBeLessThanOrEqual(headerBox.x + headerBox.width)
    expect(tracksBox.y + tracksBox.height).toBeLessThanOrEqual(headerBox.y + headerBox.height)
    expect(headerBox.y + headerBox.height).toBeCloseTo(plotBox.y)
    if (width === 440) {
      await expect(header.getByTestId('point-size-inline')).toBeHidden()
      await expect(header.getByTestId('point-size-popover-trigger')).toBeVisible()
    }
  }
  await trackControls.getByTestId('show-track-reference').click()
  await expect(trackControls.getByTestId('show-track-difference')).toHaveAttribute(
    'aria-pressed',
    'false',
  )
  await expect(trackControls.getByTestId('show-horizontal-error')).toHaveCount(0)
})

test('tracks and selects the same epoch across dual-track deviation, position and speed views', async ({
  page,
}) => {
  await openDeviation(page, nmeaTrack(4))
  const referenceText = Array.from(
    { length: 4 },
    (_, index) =>
      `2024/04/26 03:00:0${index}.000 ${(39.98002 + index * 0.00001).toFixed(9)} ${(116.47 + index * 0.00001).toFixed(9)} 61.000 1 18`,
  ).join('\n')
  await page.getByTestId('reference-track-input').setInputFiles({
    name: 'reference-offset.pos',
    mimeType: 'text/plain',
    buffer: Buffer.from(referenceText),
  })
  await expect(page.getByTestId('comparison-match-info')).toHaveCount(0)
  await expect(page.locator('.tracking-switch')).not.toHaveClass(/is-disabled/)

  await page.evaluate(async () => {
    const { useNmea } = await import('/src/composables/gnss/useNmea.ts')
    const { useFileTimeline } = await import('/src/composables/useFileTimeline.ts')
    const data = useNmea()
    useFileTimeline().attachTimeline(data.positionEpochHistory.value, {
      mode: 'loaded',
      speed: 1,
      applyEpoch: data.applyTimelineEpoch,
    })
  })
  await page.locator('.tracking-switch').click()
  await expect(page.locator('.tracking-switch')).toHaveAttribute('aria-pressed', 'true')

  const selectView = async (name: 'Deviation' | 'Position' | 'Speed') => {
    await page.locator('.view-switch').click()
    await page.getByRole('option', { name, exact: true }).click()
  }
  const hoverChart = async (chart: ReturnType<Page['locator']>, horizontalRatio = 0.5) => {
    const bounds = (await chart.locator('.metric-plot').boundingBox())!
    await page.mouse.move(bounds.x + bounds.width * horizontalRatio, bounds.y + bounds.height / 2)
    await expect(chart.locator('.metric-tooltip')).toBeVisible()
  }
  const expectDifferenceHint = async (chart: ReturnType<Page['locator']>, unit: string) => {
    const primary = chart.locator('.metric-tooltip-primary')
    const reference = chart.locator('.metric-tooltip-reference')
    const difference = chart.locator('.metric-tooltip-difference')
    await expect(primary).toContainText('Main track')
    await expect(reference).toContainText('Reference track')
    await expect(difference).toContainText('Main − Ref')
    await expect(difference).toContainText(unit)
    const readValue = async (row: ReturnType<Page['locator']>) =>
      Number.parseFloat(await row.locator('span').last().innerText())
    expect(await readValue(difference)).toBeCloseTo(
      (await readValue(primary)) - (await readValue(reference)),
      2,
    )
  }

  await selectView('Position')
  const position = page.locator('.position-chart-grid .metric-chart').first()
  await hoverChart(position)
  await expectDifferenceHint(position, 'm')
  await expect(page.locator('.position-chart-grid .metric-reference-label')).toHaveCount(0)
  const toolbar = page.getByTestId('deviation-track-controls')
  await expect(toolbar).toBeVisible()
  await page.getByRole('button', { name: 'Show or hide position status' }).click()
  await expect(page.getByTestId('deviation-status-card')).toBeVisible()
  await expect(page.getByTestId('show-track-difference')).toBeVisible()
  await expect(page.getByTestId('show-track-difference')).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByTestId('show-track-main')).toHaveText('Main')
  await expect(page.getByTestId('show-track-reference')).toHaveText('Ref')
  await expect(page.locator('.comparison-match-info')).toHaveCount(0)
  const toolbarBounds = (await toolbar.boundingBox())!
  const plotBounds = (await position.locator('.metric-plot').boundingBox())!
  const statusCard = page.getByTestId('deviation-status-card')
  const statusBounds = (await statusCard.boundingBox())!
  const statsSelect = statusCard.getByTestId('comparison-stats-select')
  const statsSelectBounds = (await statsSelect.boundingBox())!
  expect(toolbarBounds.y + toolbarBounds.height).toBeLessThanOrEqual(plotBounds.y)
  expect(toolbarBounds.width).toBeLessThan(330)
  expect(statsSelectBounds.x).toBeGreaterThanOrEqual(statusBounds.x)
  expect(statsSelectBounds.x + statsSelectBounds.width).toBeLessThanOrEqual(
    statusBounds.x + statusBounds.width,
  )
  const toolbarFontSize = await toolbar
    .locator('.comparison-series-toggle')
    .first()
    .evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize))
  expect(toolbarFontSize).toBeLessThanOrEqual(11)

  await page.getByTestId('show-track-main').click()
  await hoverChart(position)
  await expect(position.locator('.metric-tooltip-primary')).toHaveCount(0)
  await expect(position.locator('.metric-tooltip-reference')).toBeVisible()
  await expect(position.locator('.metric-tooltip-difference')).toHaveCount(0)
  await page.getByTestId('show-track-main').click()

  await selectView('Speed')
  const speed = page.locator('.speed-chart-container .metric-chart')
  // The reference POS derives speed between fixes. Hover past the first fix.
  await hoverChart(speed, 0.85)
  await expectDifferenceHint(speed, 'km/h')
  await expect(page.locator('.speed-chart-container .metric-reference-label')).toHaveCount(0)
  await expect(toolbar).toBeVisible()
  await expect(page.getByTestId('deviation-status-card')).toBeVisible()

  await selectView('Deviation')
  await page.evaluate(async () => {
    const { useNmea } = await import('/src/composables/gnss/useNmea.ts')
    const { useFileTimeline } = await import('/src/composables/useFileTimeline.ts')
    const data = useNmea()
    const timeline = useFileTimeline()
    timeline.seekEpoch(data.positionEpochHistory.value, 0)
    timeline.setPlaybackSpeed(2)
    timeline.play()
  })
  const finalEpochTime = await page.evaluate(async (text) => {
    const { parseTrackFile } = await import('/src/core/gnss/DualTrack.ts')
    return parseTrackFile(text)!.points.at(-1)!.timeMs
  }, referenceText)
  await expect
    .poll(() => page.getByTestId('comparison-canvas').getAttribute('data-current-time-ms'))
    .toBe(String(finalEpochTime))
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, '__comparisonVisiblePixels') ?? 0))
    .toBeGreaterThan(0)

  await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('.axis-layer')!
    const context = canvas.getContext('2d')!
    const arc = context.arc.bind(context)
    const clearRect = context.clearRect.bind(context)
    context.clearRect = ((x: number, y: number, width: number, height: number) => {
      Reflect.set(window, '__selectedEpochMarkers', [])
      clearRect(x, y, width, height)
    }) as CanvasRenderingContext2D['clearRect']
    context.arc = ((
      x: number,
      y: number,
      radius: number,
      startAngle: number,
      endAngle: number,
      counterclockwise?: boolean,
    ) => {
      const markers = (Reflect.get(window, '__selectedEpochMarkers') ?? []) as object[]
      markers.push({ x, y, radius, color: String(context.fillStyle) })
      Reflect.set(window, '__selectedEpochMarkers', markers)
      arc(x, y, radius, startAngle, endAngle, counterclockwise)
    }) as CanvasRenderingContext2D['arc']
  })

  const target = await page.evaluate(
    async ({ text, index }) => {
      const { useNmea } = await import('/src/composables/gnss/useNmea.ts')
      const { compareTracks, parseTrackFile, readPrimaryTrackEpochs } =
        await import('/src/core/gnss/DualTrack.ts')
      const data = useNmea()
      const main = readPrimaryTrackEpochs(
        data.mapPositionEpochHistory,
        data.positionEpochHistory.value,
        data.statusEpochHistory.value,
      )
      const reference = parseTrackFile(text)!.points
      const comparison = compareTracks(main, reference)!
      const point = comparison.trackB[index]
      const matrix = Reflect.get(window, '__comparisonViewportTransform') as number[]
      const bounds = document
        .querySelector<HTMLCanvasElement>('.comparison-chart')!
        .getBoundingClientRect()
      return {
        timeMs: point.timeMs,
        x: bounds.left + ((point.east * matrix[0] + matrix[6] + 1) / 2) * bounds.width,
        y: bounds.top + (1 - (point.north * matrix[4] + matrix[7] + 1) / 2) * bounds.height,
      }
    },
    { text: referenceText, index: 1 },
  )
  await page.mouse.move(target.x, target.y)
  await expect(page.locator('.deviation-tooltip')).toContainText('Reference track')
  await page.mouse.click(target.x, target.y)
  await expect(page.getByTestId('comparison-canvas')).toHaveAttribute(
    'data-current-time-ms',
    String(target.timeMs),
  )

  const selectedMarkers = await page.evaluate(
    async ({ text, index }) => {
      const { useNmea } = await import('/src/composables/gnss/useNmea.ts')
      const { compareTracks, parseTrackFile, readPrimaryTrackEpochs } =
        await import('/src/core/gnss/DualTrack.ts')
      const data = useNmea()
      const main = readPrimaryTrackEpochs(
        data.mapPositionEpochHistory,
        data.positionEpochHistory.value,
        data.statusEpochHistory.value,
      )
      const comparison = compareTracks(main, parseTrackFile(text)!.points)!
      const matrix = Reflect.get(window, '__comparisonViewportTransform') as number[]
      const canvas = document.querySelector<HTMLCanvasElement>('.axis-layer')!
      const screen = (point: { east: number; north: number }) => ({
        x: ((point.east * matrix[0] + matrix[6] + 1) / 2) * canvas.clientWidth,
        y: (1 - (point.north * matrix[4] + matrix[7] + 1) / 2) * canvas.clientHeight,
      })
      return {
        expected: [screen(comparison.trackA[index]), screen(comparison.trackB[index])],
        markers: (Reflect.get(window, '__selectedEpochMarkers') ?? []) as Array<{
          x: number
          y: number
          radius: number
        }>,
      }
    },
    { text: referenceText, index: 1 },
  )
  for (const expected of selectedMarkers.expected) {
    expect(
      selectedMarkers.markers.some(
        (marker) =>
          marker.radius === 12 &&
          Math.abs(marker.x - expected.x) < 1 &&
          Math.abs(marker.y - expected.y) < 1,
      ),
    ).toBe(true)
  }
  await expectGlobalTrackUnchanged(page)
})
