import { expect, test } from '@playwright/test'
import { openSolver } from './support/gnssSolver'

for (const { engine, expected } of [
  { engine: 'rnx2rtkp', expected: 'C:/new-rover/session/rover.pos' },
  { engine: 'starrtk', expected: 'C:/new-rover/session/rover.starrtk.pos' },
] as const) {
  test(`moves the ${engine} post output into the selected Rover directory`, async ({ page }) => {
    const panel = await openSolver(page, 'post')
    if (engine === 'starrtk') {
      const engineRow = panel.locator('.file-row').filter({ hasText: 'Processing engine' })
      await engineRow.locator('.el-select').click()
      await page.getByRole('option', { name: 'StarRTK-OG', exact: true }).click()
    }
    const roverRow = panel.locator('.file-row').filter({ hasText: 'RINEX OBS: Rover' }).first()
    const output = panel.locator('.file-row').filter({ hasText: 'Solution file' }).locator('input')
    await output.fill('/elsewhere/custom.pos')
    await page.evaluate(() => {
      window.electronAPI.openFileDialog = async () => ['C:/new-rover/session/rover.obs']
    })

    await roverRow.getByRole('button').click()

    await expect(roverRow.locator('input')).toHaveValue('C:/new-rover/session/rover.obs')
    await expect(output).toHaveValue(expected)
  })
}

test('keeps input and output paths unchanged when switching between engines', async ({ page }) => {
  const panel = await openSolver(page, 'post')
  const rover = panel.locator('.file-row').filter({ hasText: 'RINEX OBS: Rover' }).locator('input')
  const base = panel
    .locator('.file-row')
    .filter({ hasText: 'RINEX OBS: Base station' })
    .locator('input')
  const navigation = panel.locator('.file-row').filter({ hasText: 'NAV' }).locator('input')
  const output = panel.locator('.file-row').filter({ hasText: 'Solution file' }).locator('input')
  await rover.fill('/custom/rover.obs')
  await base.fill('/custom/base.obs')
  await navigation.fill('/custom/rover.nav')
  await output.fill('/custom/solution.pos')
  const engineRow = panel.locator('.file-row').filter({ hasText: 'Processing engine' })

  for (const engine of ['StarRTK-OG', 'RTKLIB-EX', 'OpenGNSS'] as const) {
    await engineRow.locator('.el-select').click()
    await page.getByRole('option', { name: engine, exact: true }).click()
    await expect(rover).toHaveValue('/custom/rover.obs')
    await expect(base).toHaveValue('/custom/base.obs')
    await expect(navigation).toHaveValue('/custom/rover.nav')
    await expect(output).toHaveValue('/custom/solution.pos')
  }
})

test('links input directories for manual and selected Rover paths when enabled', async ({
  page,
}) => {
  const panel = await openSolver(page, 'post')
  const link = panel.getByRole('switch', { name: 'Link input directories' })
  const linkControl = panel.locator('.input-files-title .el-switch')
  const roverRow = panel.locator('.file-row').filter({ hasText: 'RINEX OBS: Rover' })
  const rover = roverRow.locator('input')
  const base = panel
    .locator('.file-row')
    .filter({ hasText: 'RINEX OBS: Base station' })
    .locator('input')
  const navigation = panel
    .locator('.file-row')
    .filter({ hasText: 'NAV / CLK / SP3' })
    .locator('input')

  await expect(link).not.toBeChecked()
  await rover.fill('D:/manual/first.obs')
  await rover.press('Tab')
  await expect(base).toHaveValue('/data/base.obs')
  await expect(navigation.first()).toHaveValue('/data/rover.nav')

  const addNavigation = panel.getByRole('button', {
    name: /Add navigation or precise product file/,
  })
  await addNavigation.click()
  await navigation.nth(1).fill('C:/shared/precise.sp3')
  await addNavigation.click()
  await linkControl.click()
  await expect(link).toBeChecked()
  await expect(base).toHaveValue('D:/manual/base.obs')
  await expect(navigation.nth(1)).toHaveValue('D:/manual/precise.sp3')

  await rover.fill('D:/other/second.obs')
  await rover.press('Tab')
  await expect(base).toHaveValue('D:/other/base.obs')
  await expect(navigation.first()).toHaveValue('D:/other/rover.nav')
  await expect(navigation.nth(1)).toHaveValue('D:/other/precise.sp3')
  await expect(navigation.nth(2)).toHaveValue('')

  const selected = 'E:\\capture\\third.obs'
  await page.evaluate((path) => {
    window.electronAPI.openFileDialog = async () => [path]
  }, selected)
  await roverRow.getByRole('button').click()
  await expect(rover).toHaveValue(selected)
  await expect(base).toHaveValue('E:\\capture\\base.obs')
  await expect(navigation.first()).toHaveValue('E:\\capture\\rover.nav')
  await expect(navigation.nth(1)).toHaveValue('E:\\capture\\precise.sp3')
  await expect(navigation.nth(2)).toHaveValue('')

  await page.reload()
  await expect(link).toBeChecked()
  await linkControl.click()
  await rover.fill('E:/separate/fourth.obs')
  await rover.press('Tab')
  await expect(base).toHaveValue('E:\\capture\\base.obs')
  await expect(navigation.first()).toHaveValue('E:\\capture\\rover.nav')
})
