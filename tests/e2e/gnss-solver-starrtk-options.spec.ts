import { expect, test } from '@playwright/test'
import { parse } from 'yaml'
import { openSolver } from './support/gnssSolver'
import { mbExample } from '../fixtures/moving-base'

test('recognizes a Moving Base profile, then previews its real coordinates and orientation', async ({
  page,
}) => {
  const panel = await openSolver(page, 'post')
  await panel
    .locator('.file-row')
    .filter({ hasText: 'Processing engine' })
    .locator('.el-select')
    .click()
  await page.getByRole('option', { name: 'StarRTK-OG', exact: true }).click()
  await panel
    .locator('.file-row')
    .filter({ hasText: 'Executable' })
    .locator('input')
    .fill('/tools/StarRTK-OG.exe')
  await panel.getByRole('tab', { name: 'Options', exact: true }).click()
  await page.evaluate(() => {
    window.electronAPI.openFileDialog = async () => ['C:/profiles/movingbase-pos.yaml']
    window.electronAPI.rtkPostReadConfig = async () =>
      [
        'positioning: {pos1-posmode: movingbase}',
        'rtk: {pos2-baselen: 1.2, pos2-basesig: 0.005, pos2-mb-heading-offset: -5}',
        'output: {out-solformat: moving-base, out-fieldsep: ",", out-nmeahdt: "on", out-nmeaths: "on"}',
        'postprocess:',
        '  inputs: {rover: rover.obs, base: base.obs, navigation: rover.nav, solution: run.mb.csv}',
      ].join('\n')
  })
  await panel.getByRole('button', { name: 'Load YAML', exact: true }).click()
  await expect(panel.getByTestId('starrtk-passthrough')).toHaveCount(0)
  const output = panel.locator('.solver-config-output .el-select').first()
  await expect(output).toContainText('Moving Base (36 · .mb.csv)')
  await output.click()
  await page.getByRole('option', { name: 'Moving Base (27 · .csv)', exact: true }).click()
  await output.click()
  await page.getByRole('option', { name: 'Moving Base (36 · .mb.csv)', exact: true }).click()
  await panel.getByPlaceholder('Search StarRTK-OG options').fill('pos2-mb-heading-offset')
  await expect(panel.locator('[data-ex-option="pos2-mb-heading-offset"] input')).toHaveValue('-5')
  await panel.getByRole('button', { name: 'Execute', exact: true }).click()
  await expect
    .poll(() =>
      page.evaluate(() => Reflect.get(window, '__solverPostRequest')?.options.outputFormat),
    )
    .toBe('moving-base')
  const request = await page.evaluate(() => Reflect.get(window, '__solverPostRequest'))
  expect(request.outputPath).toBe('C:/profiles/run.mb.csv')
  expect(request.starRtkParameters['out-fieldsep']).toBe(',')
  await page.evaluate(
    (text) => Reflect.get(window, '__solverCompletePost')({ count: 4, text }),
    mbExample,
  )
  await expect(panel.locator('.solver-state.success')).toBeVisible()
  const view = page.getByTestId('mb-view')
  await expect(page.getByTestId('mb-base-track')).toBeVisible()
  await page.locator('.deviation-container .view-switch').click()
  await page.getByRole('option', { name: 'Attitude', exact: true }).click()
  await expect(view.getByTestId('mb-rate')).toContainText('50.0%')
  await expect(panel.locator('.handoff-button')).toBeVisible()
  await expect(view.getByTestId('mb-point')).toContainText('39.98075293')
  await view.getByTestId('mb-base').click()
  await expect(view.getByTestId('mb-point')).toContainText('39.98074438')
})

test('loads, edits, saves and runs a scoped StarRTK-OG YAML with rover-only post-processing', async ({
  page,
}) => {
  const panel = await openSolver(page, 'post')
  const engineRow = panel.locator('.file-row').filter({ hasText: 'Processing engine' })
  await engineRow.locator('.el-select').click()
  await page.getByRole('option', { name: 'StarRTK-OG', exact: true }).click()
  await panel
    .locator('.file-row')
    .filter({ hasText: 'Executable' })
    .locator('input')
    .fill('/tools/StarRTK-OG.exe')
  await panel.getByRole('tab', { name: 'Options', exact: true }).click()
  await expect(panel.locator('.solver-config-heading code')).toHaveText('.yaml')
  await expect(panel.getByTestId('starrtk-og-options')).toBeVisible()

  const source = [
    '# Local rover processing profile',
    'future-model: {files: [calibration/one.dat, calibration/two.dat]}',
    'positioning: {pos1-posmode: kinematic}',
    'rtk: {pos2-snrmask_L1: 35}',
    'postprocess:',
    '  positioning: {pos1-posmode: single}',
    '  spp: {pos3-spp-mode: rwls, pos3-snrmask_L1: 15, pos3-doppler-sign: adaptive}',
    '  output: {out-solformat: next-pos}',
    '  inputs: {rover: rover.obs, navigation: rover.nav, solution: result.pos}',
    'realtime:',
    '  positioning: {pos1-posmode: static}',
    '',
  ].join('\n')
  await page.evaluate((config) => {
    window.electronAPI.openFileDialog = async () => ['C:/profiles/og.yml']
    window.electronAPI.rtkPostReadConfig = async () => config
    window.electronAPI.rtkPostSaveConfig = async (request) => {
      Reflect.set(window, '__exportStarRtkOg', request)
      return 'C:/profiles/og-saved.yaml'
    }
  }, source)
  await panel.getByRole('button', { name: 'Load YAML', exact: true }).click()
  await expect(panel.locator('.ex-config-path')).toHaveText('C:/profiles/og.yml')
  await expect(panel.getByTestId('starrtk-passthrough')).toContainText('3 additional YAML entries')
  await panel.getByText('StarRTK-OG YAML', { exact: true }).click()
  const editor = panel.getByTestId('starrtk-yaml-editor')
  await expect(editor).toHaveValue(source)
  await editor.fill('positioning: [')
  await expect(panel.getByRole('button', { name: 'Save YAML', exact: true })).toBeDisabled()
  await editor.fill(source)

  const search = panel.getByPlaceholder('Search StarRTK-OG options')
  await search.fill('pos3-spp-mode')
  await expect(panel.locator('[data-ex-option="pos3-spp-mode"]')).toContainText('rwls')
  await search.fill('pos3-doppler-sign')
  await expect(panel.locator('[data-ex-option="pos3-doppler-sign"]')).toContainText('YAML')
  await search.fill('pos3-snrmask_L1')
  const sppSnr = panel.locator('[data-ex-option="pos3-snrmask_L1"] input')
  await expect(sppSnr).toHaveValue('15')
  await sppSnr.fill('17')
  await sppSnr.press('Tab')
  await expect(editor).toHaveValue(/pos3-snrmask_L1: 17/)
  await search.fill('pos2-snrmask_L1')
  await expect(panel.locator('[data-ex-option="pos2-snrmask_L1"] input')).toHaveValue('35')
  await panel.getByRole('button', { name: 'Save YAML', exact: true }).click()
  const saved = await page.evaluate(() => Reflect.get(window, '__exportStarRtkOg'))
  const exported = parse(saved.content)
  expect(saved.format).toBe('yaml')
  expect(saved.content).toContain('# Local rover processing profile')
  expect(exported.postprocess.spp).toMatchObject({
    'pos3-snrmask_L1': 17,
    'pos3-spp-mode': 'rwls',
    'pos3-doppler-sign': 'adaptive',
  })
  expect(exported.postprocess.output['out-solformat']).toBe('next-pos')
  expect(exported['future-model']).toEqual(parse(source)['future-model'])
  expect(exported.postprocess.inputs.rover).toBe('C:/profiles/rover.obs')
  expect(exported.realtime.positioning['pos1-posmode']).toBe('static')
  await expect(panel.locator('.ex-config-path')).toHaveText('C:/profiles/og-saved.yaml')

  await page.reload()
  await panel.getByRole('tab', { name: 'Inputs', exact: true }).click()
  await expect(
    panel.locator('.file-row').filter({ hasText: 'RINEX OBS: Base station' }),
  ).toHaveCount(0)
  await panel.getByRole('button', { name: 'Execute', exact: true }).click()
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, '__solverPostRequest')?.engine))
    .toBe('starrtk')
  const request = await page.evaluate(() => Reflect.get(window, '__solverPostRequest'))
  expect(request.starRtkParameters).toMatchObject({
    'pos1-posmode': 'single',
    'pos3-spp-mode': 'rwls',
    'pos3-snrmask_L1': '17',
  })
  expect(request.starRtkUseProfileFormat).toBe(true)
  expect(request.starRtkConfigContent).toBe(saved.content)
  expect(request.roverObsPath).toBe('C:/profiles/rover.obs')
  expect(request.navPaths).toEqual(['C:/profiles/rover.nav'])
  await page.evaluate(() => Reflect.get(window, '__solverCompletePost')({ count: 2 }))
})

test('uses the real-time YAML override and starts a single RTCM3 rover input', async ({ page }) => {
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
  await expect(panel.locator('.stream-section')).toHaveCount(2)
  await panel.getByRole('tab', { name: 'Options', exact: true }).click()
  const source = [
    'positioning: {pos1-posmode: kinematic}',
    'realtime:',
    '  positioning: {pos1-posmode: single}',
    '  spp: {pos3-spp-mode: ekf}',
    '  streams:',
    '    inpstr1-type: file',
    '    inpstr1-path: rover.rtcm3',
    '    inpstr1-format: rtcm3',
    '    outstr1-type: file',
    '    outstr1-path: live.nmea',
    '    outstr1-format: nmea',
    '    future-transport: {modes: [a, b]}',
    '  server: {reference-week: 2311, reference-sow: 207411}',
    '',
  ].join('\n')
  await page.evaluate((config) => {
    window.electronAPI.openFileDialog = async () => ['C:/profiles/live.yaml']
    window.electronAPI.rtkPostReadConfig = async () => config
  }, source)
  await panel.getByRole('button', { name: 'Load YAML', exact: true }).click()
  await expect(panel.locator('.ex-config-path')).toHaveText('C:/profiles/live.yaml')
  await expect(panel.getByText('Maximum base age (s)', { exact: true })).toHaveCount(0)
  await panel.getByRole('tab', { name: 'Inputs', exact: true }).click()
  await expect(panel.locator('.stream-section')).toHaveCount(1)
  await expect(panel.locator('.stream-section .stream-path input')).toHaveValue(
    'C:/profiles/rover.rtcm3',
  )
  await panel.getByRole('button', { name: 'Start', exact: true }).click()
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, '__solverLiveRequest')?.engine))
    .toBe('starrtk')
  const request = await page.evaluate(() => Reflect.get(window, '__solverLiveRequest'))
  expect(request.inputs).toMatchObject([
    { type: 'file', path: 'C:/profiles/rover.rtcm3', format: 'rtcm3' },
  ])
  expect(request.starRtkParameters).toMatchObject({
    'pos1-posmode': 'single',
    'pos3-spp-mode': 'ekf',
  })
  expect(request.starRtkReference).toEqual({ week: 2311, secondsOfWeek: 207411 })
  expect(request.starRtkConfigContent).toBe(source)
  expect(request.outputPath).toBe('C:/profiles/live.nmea')
  expect(request.starRtkSolutionFormat).toBe('nmea')
  expect(request.starRtkMaxBaseAgeS).toBeUndefined()
})
