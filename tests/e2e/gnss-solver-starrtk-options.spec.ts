import { expect, test } from '@playwright/test'
import { parse } from 'yaml'
import { openSolver } from './support/gnssSolver'

test('loads, edits, saves and runs a scoped StarRTK-OG YAML with rover-only post-processing', async ({ page }) => {
  const panel = await openSolver(page, 'post')
  const engineRow = panel.locator('.file-row').filter({ hasText: 'Processing engine' })
  await engineRow.locator('.el-select').click()
  await page.getByRole('option', { name: 'StarRTK-OG', exact: true }).click()
  await panel.locator('.file-row').filter({ hasText: 'Executable' }).locator('input')
    .fill('/tools/StarRTK-OG.exe')
  await panel.getByRole('tab', { name: 'Options', exact: true }).click()
  await expect(panel.locator('.solver-config-heading code')).toHaveText('.yaml')
  await expect(panel.getByTestId('starrtk-og-options')).toBeVisible()

  const source = [
    '# Local rover processing profile',
    'positioning: {pos1-posmode: kinematic}',
    'rtk: {pos2-snrmask_L1: 35}',
    'postprocess:',
    '  positioning: {pos1-posmode: single}',
    '  spp: {pos3-spp-mode: ekf, pos3-snrmask_L1: 15}',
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
  await panel.getByText('StarRTK-OG YAML', { exact: true }).click()
  const editor = panel.getByTestId('starrtk-yaml-editor')
  await expect(editor).toHaveValue(source)
  await editor.fill('positioning: [')
  await expect(panel.getByRole('button', { name: 'Save YAML', exact: true })).toBeDisabled()
  await editor.fill(source)

  const search = panel.getByPlaceholder('Search StarRTK-OG options')
  await search.fill('pos3-snrmask_L1')
  const sppSnr = panel.locator('[data-ex-option="pos3-snrmask_L1"] input')
  await expect(sppSnr).toHaveValue('15')
  await sppSnr.fill('17')
  await sppSnr.press('Tab')
  await search.fill('pos2-snrmask_L1')
  await expect(panel.locator('[data-ex-option="pos2-snrmask_L1"] input')).toHaveValue('35')
  await panel.getByRole('button', { name: 'Save YAML', exact: true }).click()
  const saved = await page.evaluate(() => Reflect.get(window, '__exportStarRtkOg'))
  const exported = parse(saved.content)
  expect(saved.format).toBe('yaml')
  expect(saved.content).toContain('# Local rover processing profile')
  expect(exported.postprocess.spp).toMatchObject({ 'pos3-snrmask_L1': 17, 'pos3-spp-mode': 'ekf' })
  expect(exported.postprocess.inputs.rover).toBe('C:/profiles/rover.obs')
  expect(exported.realtime.positioning['pos1-posmode']).toBe('static')
  await expect(panel.locator('.ex-config-path')).toHaveText('C:/profiles/og-saved.yaml')

  await panel.getByRole('tab', { name: 'Inputs', exact: true }).click()
  await expect(panel.locator('.file-row').filter({ hasText: 'RINEX OBS: Base station' })).toHaveCount(0)
  await panel.getByRole('button', { name: 'Execute', exact: true }).click()
  await expect.poll(() => page.evaluate(() => Reflect.get(window, '__solverPostRequest')?.engine))
    .toBe('starrtk')
  const request = await page.evaluate(() => Reflect.get(window, '__solverPostRequest'))
  expect(request.starRtkParameters).toMatchObject({
    'pos1-posmode': 'single', 'pos3-spp-mode': 'ekf', 'pos3-snrmask_L1': '17',
  })
  expect(request.roverObsPath).toBe('C:/profiles/rover.obs')
  expect(request.navPaths).toEqual(['C:/profiles/rover.nav'])
  await page.evaluate(() => Reflect.get(window, '__solverCompletePost')({ count: 2 }))
})

test('uses the real-time YAML override and starts a single RTCM3 rover input', async ({ page }) => {
  const panel = await openSolver(page, 'realtime')
  await panel.locator('.file-row').filter({ hasText: 'Real-time engine' }).locator('.el-select').click()
  await page.getByRole('option', { name: 'StarRTK-OG', exact: true }).click()
  await panel.locator('.file-row').filter({ hasText: 'Executable' }).locator('input')
    .fill('/tools/StarRTK-OG.exe')
  await expect(panel.locator('.stream-section')).toHaveCount(2)
  await panel.getByRole('tab', { name: 'Options', exact: true }).click()
  const source = [
    'positioning: {pos1-posmode: kinematic}',
    'realtime:',
    '  positioning: {pos1-posmode: single}',
    '  spp: {pos3-spp-mode: ekf}',
    '  streams: {inpstr1-type: file, inpstr1-path: rover.rtcm3, inpstr1-format: rtcm3}',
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
  await expect(panel.locator('.stream-section .stream-path input')).toHaveValue('C:/profiles/rover.rtcm3')
  await panel.getByRole('button', { name: 'Start', exact: true }).click()
  await expect.poll(() => page.evaluate(() => Reflect.get(window, '__solverLiveRequest')?.engine))
    .toBe('starrtk')
  const request = await page.evaluate(() => Reflect.get(window, '__solverLiveRequest'))
  expect(request.inputs).toMatchObject([{ type: 'file', path: 'C:/profiles/rover.rtcm3', format: 'rtcm3' }])
  expect(request.starRtkParameters).toMatchObject({ 'pos1-posmode': 'single', 'pos3-spp-mode': 'ekf' })
  expect(request.starRtkReference).toEqual({ week: 2311, secondsOfWeek: 207411 })
})
