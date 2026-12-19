import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

const wire = Buffer.from('d300133ed00103000000000080000000000000000000a909c3', 'hex')
const nmea = (time: string) => {
  const s = 'GNGGA,' + time + ',3100.000,N,12100.000,E,4,11,0.9,15,M,10,M,,'
  const sum = [...s].reduce((a, b) => a ^ b.charCodeAt(0), 0)
  return Buffer.from('$' + s + '*' + sum.toString(16).padStart(2, '0') + '\r\n')
}
const first = nmea('235959.00'),
  second = nmea('000000.00')
const bytes = Buffer.concat([first, wire, second, wire])

test.beforeEach(async ({ page }) => {
  await page.route('**/*', (route) => {
    const host = new URL(route.request().url()).hostname
    return !host || ['127.0.0.1', 'localhost', '[::1]'].includes(host)
      ? route.continue()
      : route.abort()
  })
  await page.addInitScript(() => {
    localStorage.setItem('nav-tools:locale', 'en-US')
    const files: Record<string, number[] | string> = {}
    Reflect.set(window, '__captured', files)
    const click = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () {
      if (!this.download || !this.href.startsWith('blob:')) return click.call(this)
      const name = this.download
      void fetch(this.href)
        .then((r) => r.arrayBuffer())
        .then((buffer) => {
          files[name] =
            buffer.byteLength < 1000
              ? [...new Uint8Array(buffer)]
              : new TextDecoder().decode(
                  new Uint8Array(buffer, 0, Math.min(4096, buffer.byteLength)),
                )
        })
    }
  })
})
async function drop(page: Page, buf: Buffer, name = 'sample.dat') {
  await page.evaluate(
    async ({ bytes, name }) => {
      const p = '/src/hooks/useDevice.ts'
      const { useDevice } = await import(/* @vite-ignore */ p)
      const transfer = new DataTransfer()
      transfer.items.add(new File([Uint8Array.from(atob(bytes), (b) => b.charCodeAt(0))], name))
      await useDevice().handleDrop(new DragEvent('drop', { dataTransfer: transfer }))
    },
    { bytes: buf.toString('base64'), name },
  )
}
async function state(page: Page, step = 0) {
  return page.evaluate(async (step) => {
    const p = '/src/composables/gnss/useNmea.ts',
      q = '/src/composables/flow/useConsole.ts',
      r = '/src/composables/useFileTimeline.ts',
      s = '/src/composables/useGnssRaw.ts'
    const { useNmea } = await import(/* @vite-ignore */ p)
    const { useConsole } = await import(/* @vite-ignore */ q)
    const { useFileTimeline } = await import(/* @vite-ignore */ r)
    const { useGnssRaw } = await import(/* @vite-ignore */ s)
    const timeline = useFileTimeline()
    if (step) timeline.stepEpoch(step)
    const data = useNmea().mapPositionEpochHistory
    return {
      fixes: data.length,
      quality: data.length ? data.getValue('QUALITY', 0) : null,
      duration: timeline.durationMilliseconds.value,
      cursor: timeline.cursorIndex.value,
      length: timeline.totalEpochs.value,
      order: useConsole(true)
        .filteredMessages.value.slice(0, 8)
        .map((m: { dataType: string }) => m.dataType),
      frames: useGnssRaw().dataset.value?.stats.framesOk,
    }
  }, step)
}
test('GNSS drop links valid receiver fixes to ordered mixed frames and exports both protocols byte for byte', async ({
  page,
}) => {
  await page.goto('/#app/gnss')
  await drop(page, bytes)
  await expect(page.getByTestId('mixed-summary')).toBeVisible()
  expect(await state(page)).toMatchObject({
    fixes: 2,
    quality: 4,
    duration: 1000,
    cursor: 3,
    length: 4,
    order: ['nmea', 'rtcm3', 'nmea', 'rtcm3'],
  })
  expect(await state(page, -1)).toMatchObject({ cursor: 2 })
  expect(await state(page, -1)).toMatchObject({ cursor: 1 })
  await page.getByTestId('mixed-summary').click()
  const panel = page.getByTestId('mixed-panel')
  await expect(panel.getByTestId('mixed-nmea')).toHaveText('2')
  await expect(panel.getByTestId('mixed-rtcm')).toHaveText('2')
  const quality = panel.getByTestId('mixed-quality')
  await quality.locator('summary').click()
  await expect(quality.getByTestId('mixed-rate')).toHaveText('100.00%')
  await expect(quality.getByTestId('mixed-satellites')).toHaveText('11 – 11')
  await quality.locator('summary').click()
  await expect(panel.getByRole('button', { name: 'RINEX' })).toBeDisabled()
  for (const [label, expected] of [
    ['NMEA', Buffer.concat([first, second])],
    ['RTCM3', Buffer.concat([wire, wire])],
  ] as const) {
    await panel.getByRole('button', { name: label, exact: true }).click()
    await expect
      .poll(() =>
        page.evaluate(
          (name) => Reflect.get(window, '__captured')[name],
          'sample.' + label.toLowerCase(),
        ),
      )
      .toEqual([...expected])
  }
  await page.keyboard.press('Escape')
  await drop(page, Buffer.concat([first, second]), 'normal.nmea')
  await expect(page.getByTestId('mixed-summary')).toHaveCount(0)
})
test('GNSS-Raw file picker routes only verified RTCM frames to WASM', async ({ page }) => {
  await page.goto('/#app/gnssraw')
  await page.getByTitle('Input', { exact: true }).click()
  const dialog = page.locator('.data-input-dialog')
  const picker = page.waitForEvent('filechooser')
  await dialog.getByRole('button', { name: 'Select File', exact: true }).click()
  await (
    await picker
  ).setFiles({ name: 'test.nmea&rtcm', mimeType: 'application/octet-stream', buffer: bytes })
  await expect(dialog.locator('#pane-file .format-detected')).toContainText('NMEA + RTCM3')
  await dialog.getByRole('button', { name: 'OK', exact: true }).click()
  await expect(page.locator('.gnssraw-frames tbody')).toContainText('1005')
  expect(await state(page)).toMatchObject({ frames: 2, fixes: 2 })
})

test('the native split path submits file metadata only and cancels a pending write on source change', async ({
  page,
}) => {
  await page.goto('/#app/gnss')
  await drop(page, bytes, 'sample.nmea&rtcm')
  await expect(page.getByTestId('mixed-summary')).toBeVisible()
  await page.evaluate(async () => {
    const path = '/src/composables/gnss/useMixedGnss.ts'
    const { mixedFile } = await import(/* @vite-ignore */ path)
    mixedFile.value.path = 'C:/receiver/sample.nmea&rtcm'
    let finish: () => void
    Reflect.set(window, 'electronAPI', {
      ...Reflect.get(window, 'electronAPI'),
      saveMixedFile: (request: unknown) => {
        Reflect.set(window, 'splitRequest', request)
        return new Promise<void>((resolve) => {
          finish = resolve
        })
      },
      cancelMixedFile: () => {
        Reflect.set(window, 'splitCancelled', true)
        finish()
      },
    })
  })
  await page.getByTestId('mixed-summary').click()
  await page.getByTestId('mixed-panel').getByRole('button', { name: 'RTCM3', exact: true }).click()
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, 'splitRequest')))
    .toEqual({
      file: 'C:/receiver/sample.nmea&rtcm',
      size: bytes.length,
      kind: 'rtcm3',
      lastModified: expect.any(Number),
      expectedBytes: wire.length * 2,
    })
  await page.keyboard.press('Escape')
  await drop(page, Buffer.concat([first, second]), 'normal.nmea')
  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'splitCancelled'))).toBe(true)
  expect(await page.evaluate(() => Reflect.get(window, '__captured'))).toEqual({})
})

const local = process.env.NAV_TOOLS_MIXED_SAMPLE
if (local)
  test('native processing and RINEX export on the local dated field capture', async ({ page }) => {
    await page.goto('/#app/gnss')
    await drop(page, readFileSync(local), 'sample.nmea&rtcm')
    await page.getByTestId('mixed-summary').click()
    const panel = page.getByTestId('mixed-panel')
    await expect(panel.getByTestId('mixed-nmea')).toHaveText('1442')
    await expect(panel.getByTestId('mixed-rtcm')).toHaveText('3647')
    await panel.getByTestId('mixed-quality').locator('summary').click()
    await expect(panel.getByTestId('mixed-rate')).toHaveText('100.00%')
    await expect(panel.getByTestId('mixed-interruptions')).toHaveText('0 / 0')
    await panel.getByTestId('mixed-quality').locator('summary').click()
    expect(await state(page)).toMatchObject({
      fixes: 721,
      quality: 4,
      duration: 720000,
      length: 5089,
    })
    await panel.getByRole('button', { name: 'RINEX', exact: true }).click()
    await expect
      .poll(() => page.evaluate(() => Reflect.get(window, '__captured')['sample.obs']), {
        timeout: 25000,
      })
      .toContain('2025     2    11    03    04   08.0000000')
    expect(await page.evaluate(() => Object.keys(Reflect.get(window, '__captured')))).toEqual([
      'sample.obs',
    ])
    expect(await state(page)).toMatchObject({ fixes: 721, frames: 3647 })
  })
