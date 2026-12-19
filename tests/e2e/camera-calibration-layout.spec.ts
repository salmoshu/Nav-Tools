import { expect, test } from '@playwright/test'
import { createCalibrationSnapshot } from '../../src/core/camera/CameraCalibrationTypes'

test('shows concise observation statistics without diagnostics or recovery panels', async ({
  page,
}) => {
  const snapshot = {
    ...createCalibrationSnapshot(),
    observing: true,
    phase: 'observing' as const,
    reason: '所有目标距离均通过独立窗口复验；标定参数已保持',
    offset: -19.62,
    writeCount: 3,
    distances: [1.22, 1.984],
    spreads: [0.016, 0.036],
    validFrames: 10610,
    invalidFrames: 0,
    reportedCount: 2,
    rawLines: ['$INSSEG,hidden raw message'],
    recovery: {
      straceCleared: true,
      tracerPidZero: true,
      paramsVerified: true,
      restored: false,
      expected: '0.555,1.087,-19.620',
      readback: '0.555,1.087,-19.620',
      detail: '隐藏的现场恢复详情',
      pendingChecks: false,
      calibSwitchRestored: true,
    },
  }
  await page.addInitScript((initial) => {
    localStorage.setItem('nav-tools:locale', 'zh-CN')
    Object.defineProperty(window, 'electronAPI', {
      value: {
        getAppVersion: async () => '1.9.8',
        getWindowState: async () => ({ maximized: false, alwaysOnTop: false }),
        cameraCalibrationSnapshot: async () => initial,
      },
    })
    Object.defineProperty(window, 'ipcRenderer', {
      value: {
        on() {},
        off() {},
        send() {},
        invoke: async () => undefined,
      },
    })
  }, snapshot)
  await page.goto(
    `/#card/${encodeURIComponent(JSON.stringify({ componentName: 'CameraParameters', title: '相机参数' }))}`,
  )
  await page.getByRole('tab', { name: '自动标定', exact: true }).click()

  const pane = page.getByRole('tabpanel', { name: '自动标定', exact: true })
  await expect(pane.locator('.workflow-section')).toHaveCount(3)
  await expect(pane.locator('.cal-hint').first()).toHaveText(
    '通过 SSH 只读观测，不修改参数。 · 有效 10610 / 无效 0 帧 · 目标 2',
  )
  await expect(pane.locator('.cal-progress, .cal-diagnostics, .cal-recovery')).toHaveCount(0)
  await expect(pane).not.toContainText('当前 OFFSET:')
  await expect(pane).not.toContainText('已写入 3 次')
  await expect(pane).not.toContainText('目标 1 中位')
  await expect(pane).not.toContainText('查看原始报文')
  await expect(pane).not.toContainText('$INSSEG,hidden raw message')
  await expect(pane).not.toContainText('现场恢复核对')
  await expect(pane).not.toContainText('所有目标距离均通过独立窗口复验；标定参数已保持')
})

test('keeps the fixed Accepted column above Remark text in a narrow calibration table', async ({
  page,
}) => {
  const snapshot = {
    ...createCalibrationSnapshot(),
    observing: true,
    busy: true,
    phase: 'sampling' as const,
    history: [
      {
        offset: -20,
        distances: [2, 3],
        errorsCm: [0, 0],
        accepted: true,
        verification: false,
      },
      {
        offset: -19.9,
        distances: [2.1, 3.1],
        errorsCm: [0.1, 0.2],
        accepted: true,
        verification: true,
      },
    ],
  }
  await page.addInitScript((snapshot) => {
    localStorage.setItem('nav-tools:locale', 'zh-CN')
    Object.defineProperty(window, 'electronAPI', {
      value: {
        getAppVersion: async () => '1.9.2',
        getWindowState: async () => ({ maximized: false, alwaysOnTop: false }),
        cameraCalibrationSnapshot: async () => snapshot,
      },
    })
    Object.defineProperty(window, 'ipcRenderer', {
      value: {
        on() {},
        off() {},
        send() {},
        invoke: async () => undefined,
      },
    })
  }, snapshot)
  await page.setViewportSize({ width: 380, height: 760 })
  await page.goto(
    `/#card/${encodeURIComponent(JSON.stringify({ componentName: 'CameraParameters', title: '相机参数' }))}`,
  )
  await page.getByRole('tab', { name: '自动标定', exact: true }).click()
  await page.screenshot({ path: 'test-results/camera-calibration-layout-debug.png' })
  await page.locator('.cal-history').scrollIntoViewIfNeeded()
  const fixed = page.getByRole('cell', { name: '是', exact: true }).first()
  await expect(fixed).toBeVisible()
  await expect(fixed).toContainText('是')
  expect(Number(await fixed.evaluate((element) => getComputedStyle(element).zIndex))).toBe(4)
  const background = await fixed.evaluate((element) => {
    const style = getComputedStyle(element)
    return { background: style.backgroundColor, overflow: style.overflow }
  })
  expect(background.background).not.toBe('rgba(0, 0, 0, 0)')
  expect(background.overflow).toBe('hidden')

  await page.locator('.cal-history .el-table__body-wrapper').evaluate((element) => {
    element.scrollLeft = element.scrollWidth
  })
  const bounds = await fixed.boundingBox()
  expect(bounds).not.toBeNull()
  expect(bounds!.x).toBeGreaterThanOrEqual(0)
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(380)
  await page.screenshot({ path: 'test-results/camera-calibration-accepted-narrow.png' })
})
