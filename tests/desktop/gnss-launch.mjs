// Run after pnpm run build:dir. Uses only synthetic local files and an isolated profile.
import { _electron as electron, expect as playwrightExpect } from '@playwright/test'
import { spawn } from 'node:child_process'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import executablePath from 'electron'

const expect = playwrightExpect.configure({ timeout: 15_000 })
const root = await realpath(tmpdir())
const dir = await mkdtemp(path.join(root, 'nav-gnss-launch-'))
const profile = path.join(dir, 'profile')
const main = path.join(dir, '主轨迹 1.pos')
const reference = path.join(dir, '参考=2.POS')
const hidden = path.join(dir, '隐藏参考 3.pos')
const invalid = path.join(dir, '无有效点.pos')
const legacy = path.join(dir, '旧版 solution.pos')
const args = [
  process.cwd(),
  '--user-data-dir=' + profile,
  '--disable-background-networking',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
]
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
delete env.VITE_DEV_SERVER_URL
let app
try {
  const rows = '2300 100 31 121 5 1 20\n2300 101 31 121 6 1 20\n'
  await writeFile(main, rows)
  await writeFile(reference, rows.replace('121 5', '121 4'))
  await writeFile(hidden, rows.replace('121 5', '121 3'))
  await writeFile(invalid, '% no epochs\n')
  await writeFile(
    legacy,
    [
      '$GPRMC,000122.00,A,3100.000,N,12100.000,E,0.0,0.0,040224,0.0,E,A*34',
      '$GPGGA,000122.00,3100.000,N,12100.000,E,4,20,1.0,5.0,M,10.0,M,,*6F',
      '',
    ].join('\n'),
  )
  app = await electron.launch({
    executablePath,
    args: [
      ...args,
      '--gnss-track=' + main,
      '--gnss-reference=' + reference,
      '--gnss-reference=' + hidden,
    ],
    env,
  })
  await app.evaluate(({ app, BrowserWindow }) => {
    for (const win of BrowserWindow.getAllWindows()) win.hide()
    app.on('browser-window-created', (_, win) => win.hide())
  })
  const first = await app.firstWindow()
  await expect(first).toHaveURL(/#app\/gnss$/)
  const loaded = first.getByTestId('load-reference-track')
  await expect(loaded).toHaveAttribute('title', /参考=2\.POS · RTKLIB POS · 2/, {
    timeout: 20000,
  })
  await expect(loaded).toHaveAttribute('title', /隐藏参考 3\.pos/)
  await expect(first.getByTestId('show-track-reference')).toHaveAttribute('aria-pressed', 'true')
  await expect(first.getByTestId('show-track-reference2')).toHaveAttribute('aria-pressed', 'false')
  await expect(first.getByTestId('show-track-difference')).toBeEnabled()
  expect(await first.evaluate(() => window.electronAPI.takeGnssLaunch())).toBeUndefined()

  const openWindow = async (...files) => {
    const opened = app.waitForEvent('window', { timeout: 20000 })
    spawn(executablePath, [...args, ...files], { env, windowsHide: true })
    const page = await opened
    await expect(page).toHaveURL(/#app\/gnss$/)
    return page
  }
  const noTruth = await openWindow(
    '--gnss-track=' + main,
    '--gnss-reference=' + reference,
    '--gnss-reference=' + hidden,
    '--gnss-hide-references',
  )
  for (const key of ['reference', 'reference2']) {
    await expect(noTruth.getByTestId('show-track-' + key)).toHaveAttribute(
      'aria-pressed',
      'false',
      {
        timeout: 20000,
      },
    )
  }
  const toggle = noTruth.getByTestId('show-track-reference2')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect(first.getByTestId('show-track-reference2')).toHaveAttribute('aria-pressed', 'false')

  const badTruth = await openWindow(
    '--gnss-track=' + main,
    '--gnss-reference=' + invalid,
    '--gnss-reference=' + hidden,
  )
  await expect(badTruth.getByTestId('load-reference-track')).toHaveAttribute(
    'title',
    /隐藏参考 3\.pos/,
    {
      timeout: 20000,
    },
  )
  await expect(badTruth.getByTestId('show-track-reference')).toHaveAttribute(
    'aria-pressed',
    'false',
  )
  await expect(badTruth.getByTestId('show-track-reference2')).toHaveCount(0)

  const second = await openWindow('--gnss-track=' + legacy)
  await expect(second.getByTestId('deviation-bottom-status')).toContainText('N = 1', {
    timeout: 20000,
  })
  await expect(second.getByTestId('deviation-track-controls')).toHaveCount(0)
  await expect(loaded).toHaveAttribute('title', /参考=2\.POS · RTKLIB POS · 2/)
  console.log('GNSS 启动通过。已验证首条可见、全部隐藏、第一条无效、手动切换和独立窗口。')
} finally {
  await app?.close()
  const resolved = await realpath(dir)
  if (path.dirname(resolved) !== root || !path.basename(resolved).startsWith('nav-gnss-launch-'))
    throw new Error('Unexpected test profile location')
  await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
