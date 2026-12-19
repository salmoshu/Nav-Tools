import { expect, test } from '@playwright/test'
import { openSolver } from './support/gnssSolver'
import { mbExample, mbRow } from '../fixtures/moving-base'

for (const layout of ['POS', 'Moving Base']) {
  test(`opens an immutable ${layout} result in GNSS and returns to the intact source workspace`, async ({
    page,
  }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))

    await page.addInitScript(() => {
      localStorage.setItem(
        'nav-tools:custom-applications',
        JSON.stringify([
          {
            id: 'gnsslib',
            name: 'My GNSS-Lib',
            description: 'Handoff source workspace',
            icon: 'satellite',
            accent: '#7c3aed',
            windowIds: ['gnsslib-solver', 'raw-messages', 'gnss-deviation'],
          },
          {
            id: 'gnss',
            name: 'My GNSS',
            description: 'Handoff target workspace',
            icon: 'position',
            accent: '#0ea5e9',
            windowIds: ['gnss-deviation', 'gnss-signals', 'sky-plot', 'raw-messages'],
          },
        ]),
      )
    })

    const panel = await openSolver(page, 'post', true, 'zh-CN')
    await panel.locator('.execute-button').click()
    await expect.poll(() => page.evaluate(() => Reflect.get(window, '__solverPostCalls'))).toBe(1)

    await page.evaluate(
      (text) => {
        Reflect.set(
          window.electronAPI,
          'appHandoffCreateSolutionSnapshot',
          async (request: {
            sourcePath: string
            runId: string
            kind: 'completed-result' | 'realtime-snapshot'
            format: 'nmea' | 'rtklib-pos'
          }) => {
            Reflect.set(window, '__handoffSnapshotRequest', request)
            return {
              artifact: {
                artifactId: 'handoff-e2e',
                producerAppId: 'gnsslib',
                runId: request.runId,
                createdAt: '2024-07-30T00:00:10.000Z',
                kind: request.kind,
                files: [
                  {
                    path: '/data/handoff-e2e-solution-with-an-intentionally-long-file-name-for-header-layout.pos',
                    role: 'solution',
                    format: request.format,
                    sizeBytes: 512,
                    modifiedAt: '2024-07-30T00:00:10.000Z',
                  },
                ],
              },
              recordCount: 5,
            }
          },
        )
        Reflect.get(window, '__solverCompletePost')({ count: 5, text })
      },
      layout === 'Moving Base' ? mbExample + mbRow({ sow_s: 207419.4 }, ',') + '\n' : undefined,
    )

    await expect(panel.locator('.solver-state')).toHaveText('解算完成')
    const buttonGap = await panel.evaluate((element) => {
      const execute = element.querySelector('.execute-button')!.getBoundingClientRect()
      const handoff = element.querySelector('.handoff-button')!.getBoundingClientRect()
      return {
        actual: handoff.left - execute.right,
        expected: parseFloat(getComputedStyle(element).getPropertyValue('--ui-space-md')),
      }
    })
    expect(buttonGap.actual).toBe(buttonGap.expected)
    if (layout === 'Moving Base') {
      await expect(page.getByTestId('mb-base-track')).toBeVisible()
      await page.locator('.deviation-container .view-switch').click()
      await page.getByRole('option', { name: '定向图', exact: true }).click()
      await expect(page.getByTestId('mb-rate')).toContainText('60.0%')
    }
    await page.setViewportSize({ width: 1000, height: 720 })
    await panel.getByRole('button', { name: '在 GNSS 中检核', exact: true }).click()

    const successMessage = page.locator('.el-message--success').last()
    await expect(successMessage).toBeVisible()
    const messageBounds = (await successMessage.boundingBox())!
    expect(messageBounds.y).toBeGreaterThan(360)
    expect(messageBounds.x).toBeGreaterThan(500)
    await expect(page.locator('.handoff-return')).toBeVisible()
    await expect(page.locator('.handoff-return')).toHaveText('返回 My GNSS-Lib')
    const appName = page.locator('.context-app-name')
    const fileName = page.locator('.context-file-name')
    await expect(appName).toHaveText('My GNSS')
    await expect(appName).toHaveCSS('text-overflow', 'clip')
    await expect(fileName).toHaveText(
      'handoff-e2e-solution-with-an-intentionally-long-file-name-for-header-layout.pos',
    )
    await expect(fileName).toHaveCSS('text-overflow', 'ellipsis')
    expect(await fileName.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(
      true,
    )
    await expect(page.locator('.deviation-container')).toBeVisible()
    if (layout === 'Moving Base') await expect(page.getByTestId('mb-rate')).toContainText('60.0%')
    expect(
      await page.evaluate(() => Reflect.get(window, '__handoffSnapshotRequest')),
    ).toMatchObject({
      sourcePath: '/data/rover.pos',
      kind: 'completed-result',
      format: 'rtklib-pos',
    })

    const deviationCard = page
      .locator('.box-card')
      .filter({ has: page.locator('.deviation-container') })
    await deviationCard.getByRole('button', { name: '全屏展示', exact: true }).click()
    const panelTitle = page.locator('.context-panel-title')
    await expect(panelTitle).toBeVisible()
    await expect(panelTitle).toHaveCSS('text-overflow', 'clip')
    expect(
      await panelTitle.evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
    ).toBe(true)
    await expect(fileName).toHaveCSS('text-overflow', 'ellipsis')
    await page.getByRole('button', { name: '退出组件全屏', exact: true }).click()

    await page.locator('.handoff-return').click()
    await expect(panel).toBeVisible()
    await expect(panel.locator('.solver-state')).toHaveText('解算完成')
    await expect(panel.locator('.solver-run-metrics')).toContainText('5')
    await expect(page.locator('.context-app-name')).toHaveText('My GNSS-Lib')
    await expect(page.locator('.handoff-return')).toHaveCount(0)
    if (layout === 'Moving Base') await expect(page.getByTestId('mb-rate')).toContainText('60.0%')
    expect(errors).toEqual([])
  })
}
