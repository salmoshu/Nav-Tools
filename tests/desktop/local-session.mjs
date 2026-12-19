import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

/** Desktop regression fixtures run in disposable profiles, with DNS limited to loopback. */
export async function localSession(name) {
  if (!/^[a-z-]+$/.test(name)) throw new Error('测试名称无效')
  const root = await realpath(tmpdir())
  const dir = await mkdtemp(path.join(root, 'nav-' + name + '-'))
  const profile = path.join(dir, 'profile')
  const dispose = async () => {
    const resolved = await realpath(dir)
    if (resolved !== dir || path.dirname(resolved) !== root) throw new Error('测试目录校验失败')
    await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.VITE_DEV_SERVER_URL
  const args = [
    '--user-data-dir=' + path.resolve(profile),
    '--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
  ]
  return { args, env, dir, profile, dispose }
}

export async function isolateWindows(app, profile) {
  const actual = await app.evaluate(({ app, BrowserWindow }) => {
    const hide = (win) => {
      win.webContents.setBackgroundThrottling(false)
      win.hide()
    }
    for (const win of BrowserWindow.getAllWindows()) hide(win)
    app.on('browser-window-created', (_, win) => hide(win))
    return app.getPath('userData')
  })
  if (path.relative(profile, actual) !== '') throw new Error('桌面回归未使用独立的临时配置')
}
