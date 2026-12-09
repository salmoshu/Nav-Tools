import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect } from '@playwright/test'

// Run with the unpacked or installed Nav-Tools.exe, or with electron.exe --source.
const executablePath = path.resolve(process.argv[2])
const appArgs = process.argv.includes('--source') ? [process.cwd()] : []
const testPersonalProfile = process.argv.includes('--with-profile')
const temporaryRoot = await realpath(os.tmpdir())
const profile = await mkdtemp(path.join(temporaryRoot, 'nav-tools-powershell-smoke-'))
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
delete env.VITE_DEV_SERVER_URL

let app
try {
  app = await electron.launch({ executablePath, args: [...appArgs, `--user-data-dir=${profile}`], env })
  const actualProfile = await app.evaluate(({ app: electronApp, BrowserWindow }) => {
    const hide = (window) => {
      window.webContents.setBackgroundThrottling(false)
      window.hide()
    }
    for (const window of BrowserWindow.getAllWindows()) hide(window)
    electronApp.on('browser-window-created', (_event, window) => hide(window))
    return electronApp.getPath('userData')
  })
  assert.equal(path.resolve(actualProfile).toLowerCase(), profile.toLowerCase())

  const page = await app.firstWindow()
  await page.waitForURL('**/index.html*')
  await page.evaluate(() => {
    const id = 'terminal-powershell-smoke'
    localStorage.setItem('nav-tools:locale', 'en-US')
    localStorage.setItem(
      'nav-tools:updater-prefs',
      JSON.stringify({ autoCheck: false, autoDownload: false }),
    )
    localStorage.setItem('nav-tools:selected-application', id)
    localStorage.setItem(
      'nav-tools:custom-applications',
      JSON.stringify([
        {
          id,
          name: 'PowerShell smoke',
          description: 'PowerShell smoke',
          icon: 'terminal',
          accent: '#3b82f6',
          windowIds: ['terminal'],
        },
      ]),
    )
    window.location.hash = `app/${id}`
  })
  await page.reload()
  const promptCount = async (id) =>
    page.evaluate(async (sessionId) => {
      const session = await window.ipcRenderer.invoke('terminal-session-attach', sessionId)
      return session?.scrollback?.split('\x1b]133;A').length - 1 || 0
    }, id)
  const statuses = () => page.evaluate(() => window.__terminalStartupStatuses)
  await page.evaluate(() => {
    window.__terminalStartupStatuses = []
    window.ipcRenderer.on('terminal-status', (_event, data) => {
      window.__terminalStartupStatuses.push({
        id: data.session.id,
        status: data.session.status,
        at: performance.now(),
      })
    })
  })

  const shell = page.getByRole('button', { name: /^PowerShell/ })
  await expect(shell).toContainText('Fast startup')
  await expect(
    page.getByRole('checkbox', { name: /Load your PowerShell profile/ }),
  ).not.toBeChecked()
  await shell.dispatchEvent('click')
  await expect(page.locator('.tab-leading.ready')).toBeVisible({ timeout: 10_000 })
  const events = await statuses()
  const startup = events.find((event) => event.status === 'connecting')
  const ready = events.find((event) => event.id === startup?.id && event.status === 'ready')
  assert.ok(startup && ready, 'PowerShell must transition from connecting to ready')
  await expect.poll(() => promptCount(ready.id)).toBeGreaterThan(0)
  const promptsBeforeEnter = await promptCount(ready.id)
  await page.locator('.xterm-helper-textarea').press('Enter')
  await expect.poll(() => promptCount(ready.id)).toBeGreaterThan(promptsBeforeEnter)
  console.log(`PowerShell fast startup ${Math.round(ready.at - startup.at)} ms, keyboard input OK`)

  if (testPersonalProfile) {
    await page.locator('.terminal-tab').dispatchEvent('contextmenu', { button: 2 })
    await page.getByRole('menuitem', { name: 'Reconfigure Terminal' }).dispatchEvent('click')
    const dialog = page.locator('.el-dialog:visible')
    await dialog.getByText('Load your PowerShell profile (e.g. Conda)', { exact: true }).evaluate((label) => label.click())
    await expect(dialog.getByRole('checkbox', { name: /Load your PowerShell profile/ })).toBeChecked()
    await dialog.getByRole('button', { name: 'Reconnect' }).dispatchEvent('click')
    await expect(dialog).not.toBeVisible()
    await expect
      .poll(
        async () => {
          const events = await statuses()
          return events.some((event) => event.id !== ready.id && event.status === 'ready')
        },
        { timeout: 35_000 },
      )
      .toBe(true)
    const layout = await page.evaluate(() => localStorage.getItem('nav-tools:terminal-layout:v3'))
    assert.match(layout, /"loadPowerShellProfile":true/)
    console.log('PowerShell with personal profile started and retained the setting')
  }
} finally {
  if (app) await app.close()
  const resolved = await realpath(profile)
  if (
    path.dirname(resolved) === temporaryRoot &&
    /^nav-tools-powershell-smoke-[a-z0-9]{6}$/i.test(path.basename(resolved))
  ) {
    await rm(resolved, { recursive: true, force: true, maxRetries: 3 })
  }
}
