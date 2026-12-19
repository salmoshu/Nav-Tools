// Run after pnpm run build:dir. Only the test process and a loopback socket exchange data.
import { _electron as electron, expect as playwrightExpect } from '@playwright/test'
import { once } from 'node:events'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import executablePath from 'electron'

const expect = playwrightExpect.configure({ timeout: 15_000 })
const root = await realpath(tmpdir())
const dir = await mkdtemp(path.join(root, 'nav-acquisition-'))
const profile = path.join(dir, 'profile')
const capture = path.join(dir, 'capture.log')
const input = path.join(dir, 'sample.pos')
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
delete env.VITE_DEV_SERVER_URL
const packets = []
const clients = []
const server = createServer((socket) => {
  clients.push(socket)
  socket.on('data', (bytes) => packets.push(bytes))
})
let app
const invoke = (page, channel, ...args) =>
  page.evaluate(([ch, params]) => window.ipcRenderer.invoke(ch, ...params), [channel, args])
const send = (page, id, data) =>
  invoke(page, 'send-data-chunk', { connectionId: id, transport: 'network', format: 'ascii', data })
async function ready(page) {
  // Hidden Electron windows can suspend requestAnimationFrame. Poll from Playwright.
  await expect
    .poll(
      () =>
        page.evaluate(() => ({
          preload: !!window.electronAPI,
          bridge: !!window.ipcRenderer,
        })),
      { timeout: 30_000 },
    )
    .toEqual({ preload: true, bridge: true })
}
async function child(page, channel, value) {
  const [created] = await Promise.all([
    app.waitForEvent('window', { timeout: 30000 }),
    invoke(page, channel, value),
  ])
  await ready(created)
  return created
}
async function messages(page) {
  const panel = await child(
    page,
    'open-card-window',
    JSON.stringify({
      componentName: 'RawMessages',
      windowId: 'raw-messages',
      title: 'Messages',
    }),
  )
  await panel.evaluate(() => {
    window.records = []
    window.ipcRenderer.on('incoming-data', (event, message) => {
      if (event !== undefined) throw new Error('原生 IPC 事件不应传到页面')
      window.records.push(message)
    })
    const cb = () => window.records.push('extra')
    const remove = window.ipcRenderer.on('incoming-data', cb)
    window.ipcRenderer.on('incoming-data', cb)
    remove()
    remove()
    window.ipcRenderer.off('incoming-data', cb)
  })
  return panel
}
async function listen(page) {
  await page.evaluate(() => {
    window.received = []
    window.ipcRenderer.on('source-data-bytes', (_, source, chunk, id) => {
      window.received.push({ source, bytes: [...new Uint8Array(chunk)], id })
    })
  })
}
try {
  await writeFile(input, '2300 100 31 121 5 1 20\n2300 101 31 121 6 1 20\n')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const target = { host: '127.0.0.1', port: server.address().port, protocol: 'tcp' }
  app = await electron.launch({
    executablePath,
    args: [
      process.cwd(),
      '--user-data-dir=' + profile,
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
      '--gnss-track=' + input,
    ],
    env,
    timeout: 60000,
  })
  const actual = await app.evaluate(({ app, BrowserWindow, dialog }, file) => {
    for (const win of BrowserWindow.getAllWindows()) win.hide()
    app.on('browser-window-created', (_, win) => win.hide())
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
    return app.getPath('userData')
  }, capture)
  expect(path.relative(profile, actual)).toBe('')
  const a = await app.firstWindow()
  await ready(a)
  const b = await child(a, 'open-application-window', { id: 'gnss', name: 'GNSS' })
  const left = await messages(a)
  const right = await messages(b)
  await a.evaluate(() => window.ipcRenderer.send('broadcast-incoming-data', 'A'))
  await b.evaluate(() => window.ipcRenderer.send('broadcast-incoming-data', 'B'))
  await expect.poll(() => left.evaluate(() => window.records)).toEqual(['A'])
  await expect.poll(() => right.evaluate(() => window.records)).toEqual(['B'])
  await listen(a)
  await listen(b)
  const open = (page) => invoke(page, 'open-network-connection', target, 'ascii')
  const { connectionId: id } = await open(a)
  await expect(open(b)).rejects.toThrow(/占用/)
  await expect(send(b, id, 'wrong')).rejects.toThrow(/不属于/)
  await invoke(b, 'close-network-connection', id)
  await expect(invoke(b, 'log-recording-start', id, 8)).rejects.toThrow(/不属于/)
  expect(await invoke(a, 'log-recording-start', id, 8)).toMatchObject({ started: true })
  await expect.poll(() => clients.length).toBe(1)
  const bytes = Buffer.from([0, 65, 255, 66, 0xd3, 10, 13])
  clients[0].write(bytes)
  const received = (page) => page.evaluate(() => window.received.flatMap((x) => x.bytes))
  await expect.poll(() => received(a)).toEqual([...bytes])
  await a.evaluate((id) => window.ipcRenderer.send('serial-data-format', 'hex', id), id)
  await send(a, id, 'OK')
  await expect.poll(() => Buffer.concat(packets).toString()).toBe('OK')
  clients[0].write(bytes)
  const expected = Buffer.concat([bytes, bytes])
  await expect.poll(() => received(a)).toEqual([...expected])
  expect(await received(b)).toEqual([])
  await invoke(a, 'close-network-connection', id)
  expect(await readFile(capture)).toEqual(expected)
  const tag = await readFile(capture + '.tag')
  expect(tag.readBigUInt64LE(tag.length - 8)).toBe(BigInt(expected.length))
  const range = await b.evaluate(async (file) => {
    const { size, lastModified } = await window.electronAPI.binaryFileInfo(file)
    const bytes = await window.electronAPI.binaryFileRead(file, 1, size - 2, lastModified)
    return [...new Uint8Array(bytes)]
  }, capture)
  expect(range).toEqual([...expected.subarray(1, -1)])
  const next = await open(b)
  await expect(send(a, id, 'stale')).rejects.toThrow(/已更改/)
  await send(b, next.connectionId, 'NEXT')
  await expect.poll(() => Buffer.concat(packets).toString()).toBe('OKNEXT')
  await b.reload()
  await expect.poll(() => clients[1]?.destroyed).toBe(true)
  const last = await open(a)
  await expect(invoke(a, 'log-recording-start', last.connectionId, 4)).rejects.toThrow(/已存在/)
  expect(await readFile(capture)).toEqual(expected)
  await invoke(a, 'close-network-connection', last.connectionId)

  const raw = path.join(dir, 'receiver.nmea&rtcm')
  const nmea = Buffer.from('$GPGGA,000122.00,3100.000,N,12100.000,E,4,20,1.0,5.0,M,10.0,M,,*6F\r\n')
  const rtcm = Buffer.from([0xd3, 0, 2, 0x43, 0x50, 0x06, 0xa2, 0x7e])
  const mixed = Buffer.concat([nmea, rtcm, nmea, rtcm])
  await writeFile(raw, mixed)
  for (const [kind, part] of [
    ['nmea', nmea],
    ['rtcm3', rtcm],
  ]) {
    const output = path.join(dir, 'receiver.' + kind)
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
    }, output)
    const result = await a.evaluate(
      async (request) =>
        window.electronAPI.saveMixedFile({
          ...request,
          ...(await window.electronAPI.binaryFileInfo(request.file)),
        }),
      { file: raw, kind, expectedBytes: part.length * 2 },
    )
    expect(result.path).toBe(output)
    expect(await readFile(output)).toEqual(Buffer.concat([part, part]))
  }
  expect(await readFile(raw)).toEqual(mixed)
  expect(await left.evaluate(() => window.records)).toEqual(['A'])
  await left.evaluate(() => {
    window.fanned = []
    window.ipcRenderer.on('incoming-data', (_event, _text, _observations, route) => {
      if (route?.mixed) window.fanned.push([...route.mixed[0].bytes])
    })
  })
  await a.evaluate(
    (bytes) =>
      window.ipcRenderer.send('broadcast-incoming-data', '', undefined, {
        mixed: [
          {
            bytes: Uint8Array.from(bytes),
            offset: 0,
            kind: 'rtcm3',
            type: '1077',
            elapsedMs: 0,
          },
        ],
      }),
    [...rtcm],
  )
  await expect.poll(() => left.evaluate(() => window.fanned)).toEqual([[...rtcm]])
  expect(await left.evaluate(() => window.records)).toEqual(['A', ''])
  expect(await right.evaluate(() => window.records)).toEqual(['B'])
  const onExit = path.join(dir, 'active-on-exit.log')
  await app.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
  }, onExit)
  const final = await open(a)
  await expect.poll(() => clients.length).toBe(4)
  expect(await invoke(a, 'log-recording-start', final.connectionId, 4)).toMatchObject({
    started: true,
  })
  const tail = Buffer.concat(Array.from({ length: 512 }, () => mixed))
  const socket = clients.at(-1)
  socket.write(tail)
  await expect
    .poll(() => a.evaluate(() => window.received.reduce((n, entry) => n + entry.bytes.length, 0)))
    .toBe(expected.length + tail.length)
  // Quit while the connection and recording are still active.
  await app.close()
  app = undefined
  await expect.poll(() => socket.destroyed).toBe(true)
  expect(await readFile(onExit)).toEqual(tail)
  const endTag = await readFile(onExit + '.tag')
  expect(endTag.readUInt32LE(endTag.length - 4)).toBe(tail.length)
  console.log('桌面双窗口、回环收发、录制、标签、分块读取、混合拆分、重载隔离和退出落盘均通过。')
} finally {
  for (const socket of clients) socket.destroy()
  server.close()
  await app?.close()
  const resolved = await realpath(dir)
  if (path.dirname(resolved) !== root || !path.basename(resolved).startsWith('nav-acquisition-'))
    throw new Error('测试目录校验失败')
  await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
