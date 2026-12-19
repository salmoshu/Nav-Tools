import { expect, test, type Page } from '@playwright/test'
import { mbRow, mbSingle } from '../fixtures/moving-base'
import { nmeaFix, sentence } from '../fixtures/nmea-heading'
import { openSolver } from './support/gnssSolver'

async function startMovingBase(page: Page, format: 'mb.csv' | 'nmea') {
  const panel = await openSolver(page, 'realtime')
  await panel
    .locator('.file-row')
    .filter({ hasText: 'Real-time engine' })
    .locator('.el-select')
    .click()
  await page.getByRole('option', { name: 'StarRTK-OG', exact: true }).click()
  await panel
    .locator('.file-row')
    .filter({ hasText: 'Executable' })
    .locator('input')
    .fill('/tools/StarRTK-OG.exe')
  await panel.getByRole('tab', { name: 'Options', exact: true }).click()
  const config = [
    'positioning: {pos1-posmode: movingbase}',
    'rtk: {pos2-baselen: 1.2, pos2-basesig: 0.005}',
    'output: {out-solformat: moving-base, out-fieldsep: ",", out-nmeahdt: "on", out-nmeaths: "on"}',
    'realtime:',
    '  streams:',
    '    inpstr1-type: file',
    '    inpstr1-path: rover.rtcm3',
    '    inpstr1-format: rtcm3',
    '    inpstr2-type: file',
    '    inpstr2-path: base.rtcm3',
    '    inpstr2-format: rtcm3',
    '    outstr1-type: file',
    '    outstr1-path: live.' + format,
    '    outstr1-format: ' + (format === 'nmea' ? 'nmea' : 'pos'),
    '  server: {reference-week: 2311, reference-sow: 207411}',
    '',
  ].join('\n')
  await page.evaluate((text) => {
    window.electronAPI.openFileDialog = async () => ['C:/profiles/mb.yaml']
    window.electronAPI.rtkPostReadConfig = async () => text
  }, config)
  await panel.getByRole('button', { name: 'Load YAML', exact: true }).click()
  await expect(panel.locator('.solver-config-output .el-select').first()).toContainText(
    format === 'nmea' ? 'NMEA' : '.mb.csv',
  )
  await panel.getByRole('tab', { name: 'Inputs', exact: true }).click()
  await expect(panel.locator('.stream-section')).toHaveCount(2)
  await panel.getByRole('button', { name: 'Start', exact: true }).click()
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, '__solverLiveRequest')))
    .toMatchObject({
      engine: 'starrtk',
      starRtkSolutionFormat: format,
      outputPath: 'C:/profiles/live.' + format,
      inputs: [{ path: 'C:/profiles/rover.rtcm3' }, { path: 'C:/profiles/base.rtcm3' }],
    })
  return panel
}

test('reopens a running StarRTK CSV and keeps a single-point epoch at the live cursor', async ({
  page,
}) => {
  const panel = await startMovingBase(page, 'mb.csv')
  const view = page.getByTestId('mb-view')
  await page.evaluate((row) => Reflect.get(window, '__solverEmitRecords')([row]), mbRow({}, ','))
  await expect(page.getByTestId('mb-base-track')).toBeVisible()
  await page.locator('.deviation-container .view-switch').click()
  await page.getByRole('option', { name: 'Attitude', exact: true }).click()
  await expect(view.getByTestId('mb-heading')).toHaveText('37.62°')
  await view.getByTestId('mb-base').click()
  await expect(view.getByTestId('mb-point')).toContainText('39.98074438')
  await page.evaluate((row) => Reflect.get(window, '__solverEmitRecords')([row]), mbSingle)
  await expect(view.getByTestId('mb-quality')).toContainText('Q5')
  await expect(view.getByTestId('mb-heading-arrow')).toHaveCount(0)
  await expect(view.getByTestId('mb-point').locator('b')).toHaveCount(0)
  await page.reload()
  await expect(panel.locator('.solver-state.running')).toBeVisible()
  await expect(view.getByTestId('mb-rate')).toContainText('1 / 2')
  await expect(view.getByTestId('mb-quality')).toContainText('Q5')
  await page.evaluate(
    (row) => Reflect.get(window, '__solverEmitRecords')([row]),
    mbRow({ sow_s: 207419.4 }, ','),
  )
  await expect(view.getByTestId('mb-rate')).toContainText('2 / 3')
  await panel.getByRole('button', { name: 'Stop', exact: true }).click()
  await page.evaluate(() => Reflect.get(window, '__solverFinishLiveStop')())
  await expect(panel.locator('.solver-state.stopped')).toBeVisible()
  await expect(view.getByTestId('mb-rate')).toContainText('2 / 3')
})

test('updates the same live GGA with split HDT and invalid THS messages', async ({ page }) => {
  await startMovingBase(page, 'nmea')
  const view = page.getByTestId('mb-view')
  await page.evaluate(
    ({ fix, hdt }) => {
      const emit = Reflect.get(window, '__solverEmitRecords')
      emit([fix])
      emit([hdt], '2024/04/23 10:00:00.000')
    },
    { fix: nmeaFix('100000.00').trim(), hdt: sentence('GNHDT,2.50,T').trim() },
  )
  await expect(view.getByTestId('mb-heading')).toHaveText('2.50°')
  await page.evaluate(
    (ths) => Reflect.get(window, '__solverEmitRecords')([ths], '2024/04/23 10:00:00.000'),
    sentence('GNTHS,,V').trim(),
  )
  await expect(view.getByTestId('mb-rate')).toContainText('0 / 1')
  await expect(view.getByTestId('mb-heading-arrow')).toHaveCount(0)
  await expect(view.getByTestId('mb-point')).toContainText('-31.00000000')
  await page.evaluate(
    (record) => Reflect.get(window, '__solverEmitRecords')([record]),
    (nmeaFix('100001.00') + sentence('GNTHS,4.5,A')).trim(),
  )
  await expect(view.getByTestId('mb-rate')).toContainText('1 / 2')
  await expect(view.getByTestId('mb-heading')).toHaveText('4.50°')
  await expect(view.getByTestId('mb-heading-arrow')).toHaveCount(0, { timeout: 5000 })
  await expect(view.getByTestId('mb-rate')).toContainText('1 / 2')
})
