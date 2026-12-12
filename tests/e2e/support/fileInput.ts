import { expect, type Page } from '@playwright/test'

export async function confirmFileInput(page: Page, name: string, contents: string, speed = 1) {
  await page.getByTitle('Input', { exact: true }).click()
  const dialog = page.locator('.data-input-dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('tab', { name: 'File Input' }).click()
  const fileChooser = page.waitForEvent('filechooser')
  await dialog.getByRole('button', { name: 'Select File', exact: true }).click()
  await (
    await fileChooser
  ).setFiles({
    name,
    mimeType: 'text/plain',
    buffer: Buffer.from(contents),
  })

  const speedGroup = dialog.locator('.input-group', { hasText: 'Replay Speed' })
  await speedGroup.locator('.el-select').click()
  await page.locator('.replay-speed-dropdown').getByText(`×${speed}`, { exact: true }).click()
  await dialog.getByRole('button', { name: 'OK', exact: true }).click()
  await expect(dialog).toBeHidden()
}
