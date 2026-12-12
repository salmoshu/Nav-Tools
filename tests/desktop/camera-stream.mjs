// Run after a production build: node tests/desktop/camera-stream.mjs [path-to-exe]
// No physical camera, credentials or external server required.
// CAMERA_CODEC=mjpeg tests fallback. CAMERA_TCP_ONLY=1 forces transport negotiation.
// CAMERA_STRESS=1 also stops during setup and disconnects the source during playback.
import { _electron as electron, expect } from '@playwright/test'
import { spawn } from 'node:child_process'
import { createSocket } from 'node:dgram'
import { once } from 'node:events'
import net from 'node:net'
import path from 'node:path'
import ffmpeg from 'ffmpeg-static'

const loopback = '127.0.0.1'
const jpeg = process.env.CAMERA_CODEC === 'mjpeg'
const tcpOnly = process.env.CAMERA_TCP_ONLY === '1'
const stress = process.env.CAMERA_STRESS === '1'
const seconds = Number(process.env.CAMERA_SECONDS ?? 10)
const sources = new Set()
const sockets = new Set()
const transports = []

// Tiny RTSP fixture. FFmpeg generates the actual RTP packets; relay them unchanged
// over the negotiated transport so the desktop player exercises its real RTSP input.
const server = net.createServer((socket) => {
  sockets.add(socket)
  socket.setNoDelay(true)
  const rtp = createSocket('udp4')
  rtp.bind(0, loopback)
  let clientPort
  let stream
  socket.on('error', () => socket.destroy())
  socket.once('close', () => {
    sockets.delete(socket)
    rtp.close()
    stream?.kill()
  })
  rtp.on('message', (packet) => {
    if (socket.destroyed) return
    if (clientPort) rtp.send(packet, clientPort, loopback)
    else
      socket.write(
        Buffer.concat([Buffer.from([36, 0, packet.length >> 8, packet.length & 255]), packet]),
      )
  })
  let buffer = Buffer.alloc(0)
  socket.on('data', (part) => {
    buffer = Buffer.concat([buffer, part])
    while (buffer.length) {
      if (buffer[0] === 36) {
        if (buffer.length < 4 || buffer.length < 4 + buffer.readUInt16BE(2)) break
        buffer = buffer.subarray(4 + buffer.readUInt16BE(2))
        continue
      }
      const end = buffer.indexOf('\r\n\r\n')
      if (end < 0) break
      const request = buffer.subarray(0, end).toString()
      buffer = buffer.subarray(end + 4)
      const method = request.split(' ')[0]
      const seq = request.match(/CSeq: (\d+)/i)[1]
      const reply = (headers = '', body = '', code = '200 OK') =>
        socket.write(
          `RTSP/1.0 ${code}\r\nCSeq: ${seq}\r\n${headers}Content-Length: ${body.length}\r\n\r\n${body}`,
        )
      if (method === 'DESCRIBE') {
        const format = jpeg
          ? 'm=video 0 RTP/AVP 26\r\na=rtpmap:26 JPEG/90000'
          : 'm=video 0 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\na=fmtp:96 packetization-mode=1'
        reply(
          'Content-Type: application/sdp\r\n',
          `v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=Local camera\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\n${format}\r\na=control:trackID=0\r\n`,
        )
      } else if (method === 'SETUP') {
        const transport = request.match(/Transport: (.+)/i)[1]
        clientPort = Number(transport.match(/client_port=(\d+)/)?.[1])
        if (clientPort && tcpOnly) {
          reply('', '', '461 Unsupported Transport')
          continue
        }
        transports.push(clientPort ? 'udp' : 'tcp')
        const port = rtp.address().port
        const ports = clientPort ? `;server_port=${port}-${port + 1}` : ''
        reply(`Session: 12345678\r\nTransport: ${transport}${ports}\r\n`)
      } else if (method === 'PLAY') {
        reply('Session: 12345678\r\nRange: npt=0.000-\r\n')
        const encoding = jpeg
          ? ['-c:v', 'mjpeg', '-pix_fmt', 'yuvj420p', '-q:v', '6', '-huffman', 'default']
          : [
              '-c:v',
              'libx264',
              '-preset',
              'ultrafast',
              '-tune',
              'zerolatency',
              '-g',
              '25',
              '-b:v',
              '5M',
            ]
        stream = spawn(
          ffmpeg,
          [
            '-hide_banner',
            '-loglevel',
            'error',
            '-re',
            '-f',
            'lavfi',
            '-i',
            `testsrc2=size=${jpeg ? '640x480' : '1920x1080'}:rate=25`,
            ...encoding,
            '-threads',
            '3',
            '-an',
            '-f',
            'rtp',
            '-rtpflags',
            'skip_rtcp',
            '-payload_type',
            jpeg ? '26' : '96',
            `rtp://127.0.0.1:${rtp.address().port}?pkt_size=1200`,
          ],
          { windowsHide: true, stdio: ['ignore', 'ignore', 'inherit'] },
        )
        sources.add(stream)
        stream.once('close', () => sources.delete(stream))
      } else {
        reply('Public: OPTIONS, DESCRIBE, SETUP, PLAY, TEARDOWN, GET_PARAMETER\r\n')
      }
    }
  })
})
server.listen(0, loopback)
await once(server, 'listening')

const executablePath = process.argv[2]
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
delete env.VITE_DEV_SERVER_URL
const args = [`--user-data-dir=${path.resolve('tmp', `camera-smoke-${Date.now()}`)}`]
if (!executablePath) args.unshift('.')
let app
let page
let sampler
try {
  app = await electron.launch({ executablePath, args, env, timeout: 60000 })
  page = await app.firstWindow()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await app.evaluate(({ ipcMain }) => {
    // The video panel normally requests a second SSH connection for measurements.
    ipcMain.removeHandler('camera-calibration-observe')
    ipcMain.handle('camera-calibration-observe', () => ({ observing: false, lastFrame: null }))
  })
  await page.evaluate((port) => {
    localStorage.setItem('nav-tools:locale', 'zh-CN')
    localStorage.setItem(
      'nav-tools:updater-prefs',
      JSON.stringify({ autoCheck: false, autoDownload: false }),
    )
    localStorage.setItem(
      'nav-tools:enabled-default-applications',
      JSON.stringify(['serial', 'gnss', 'camera']),
    )
    localStorage.setItem(
      'nav-tools:data-source-settings',
      JSON.stringify({
        version: 1,
        activeSource: 'network',
        network: {
          protocol: 'tcp',
          host: '127.0.0.1',
          port: 8080,
          loop: false,
          parser: 'raw',
          format: 'auto',
          regexPattern: '',
        },
      }),
    )
    localStorage.setItem(
      'nav-tools:camera-video',
      JSON.stringify({ version: 1, protocol: 'rtsp', port, suffix: 'local' }),
    )
  }, server.address().port)
  await page.reload()
  await page.locator('.application-card[data-application-id="camera"]').click()
  const panel = page.locator('.camera-player')
  const play = panel.getByRole('button', { name: '播放', exact: true })
  const pause = panel.getByRole('button', { name: '暂停', exact: true })
  await expect(panel.locator('.source-reference')).toContainText(
    `rtsp://127.0.0.1:${server.address().port}/local`,
  )
  const sessions = () => page.evaluate(() => window.ipcRenderer.invoke('camera-stream-sessions'))
  if (stress) {
    await play.click()
    await pause.click()
    await expect.poll(sessions).toEqual([])
    await expect.poll(() => sources.size).toBe(0)
  }
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  const taskTime = async () =>
    (await cdp.send('Performance.getMetrics')).metrics.find(
      (metric) => metric.name === 'TaskDuration',
    ).value
  const started = Date.now()
  await play.click()
  await expect(panel.locator('.video-stage.has-frame')).toBeVisible({ timeout: 30000 })
  const startMs = Date.now() - started
  const getMetrics = () =>
    app.evaluate(({ app }) =>
      app.getAppMetrics().map(({ type, pid, cpu, memory }) => ({
        type,
        pid,
        cpu: cpu.cumulativeCPUUsage,
        rss: memory.workingSetSize,
      })),
    )
  const before = await getMetrics()
  const rendererMiB = (metrics) =>
    Math.round(
      metrics.filter((entry) => entry.type === 'Tab').reduce((sum, entry) => sum + entry.rss, 0) /
        1024,
    )
  const tabMiBEvery15s = [rendererMiB(before)]
  if (seconds >= 30) {
    sampler = setInterval(() => {
      void getMetrics()
        .then((metrics) => tabMiBEvery15s.push(rendererMiB(metrics)))
        .catch(() => {})
    }, 15_000)
  }
  const taskStart = await taskTime()
  const measured = await panel.locator('.video-frame').evaluate(async (video, seconds) => {
    const canvas = document.createElement('canvas')
    canvas.width = 32
    canvas.height = 18
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    const start = performance.now()
    const gaps = []
    let changed = 0
    let last = start
    let prev
    const poll = setInterval(() => {
      ctx.drawImage(video, 0, 0, 32, 18)
      const pixels = ctx.getImageData(0, 0, 32, 18).data
      if (prev && pixels.some((v, i) => v !== prev[i])) changed++
      prev = pixels
    }, 200)
    await new Promise((resolve) => {
      const timer = setInterval(() => {
        const now = performance.now()
        gaps.push(now - last)
        last = now
        if (now - start > seconds * 1000) {
          clearInterval(timer)
          clearInterval(poll)
          resolve()
        }
      }, 16)
    })
    gaps.sort((a, b) => a - b)
    return {
      tag: video.tagName,
      mode: video.dataset.mode,
      changed,
      size: [video.naturalWidth || video.width, video.naturalHeight || video.height],
      elapsed: Math.round(last - start),
      p99Ms: Math.round(gaps[Math.floor(gaps.length * 0.99)]),
      worstMs: Math.round(gaps.at(-1)),
      over50ms: gaps.filter((gap) => gap > 50).length,
    }
  }, seconds)
  clearInterval(sampler)
  const uiTaskMs = Math.round(((await taskTime()) - taskStart) * 1000)
  const cpuSeconds = {}
  const workingSetDeltaMiB = {}
  for (const entry of await getMetrics()) {
    const baseline = before.find((other) => other.pid === entry.pid)
    if (!baseline) continue
    cpuSeconds[entry.type] = +((cpuSeconds[entry.type] || 0) + entry.cpu - baseline.cpu).toFixed(3)
    workingSetDeltaMiB[entry.type] = Math.round((entry.rss - baseline.rss) / 1024)
  }
  if (stress) {
    const retry = panel.locator('.loop-toggle .el-switch')
    await retry.click()
    const previous = transports.length
    for (const connection of sockets) connection.destroy()
    await expect(panel.locator('.video-stage.has-frame')).toHaveCount(0, { timeout: 20000 })
    await expect(panel.locator('.video-stage.has-frame')).toBeVisible({ timeout: 35000 })
    expect(transports.length).toBeGreaterThan(previous)
    await retry.click()
  }
  await pause.evaluate((button) => {
    button.addEventListener(
      'click',
      () => {
        const clickAt = performance.now()
        const observer = new MutationObserver(() => {
          if (document.querySelector('.camera-player .video-frame')) return
          window.stopLatency = performance.now() - clickAt
          observer.disconnect()
        })
        observer.observe(document.body, { subtree: true, childList: true })
      },
      { once: true, capture: true },
    )
  })
  await pause.click()
  await expect(panel.locator('.video-frame')).toHaveCount(0)
  const stopMs = await page.evaluate(() => Math.ceil(window.stopLatency))
  await expect.poll(sessions).toEqual([])
  await expect.poll(() => sources.size).toBe(0)
  await play.click()
  await expect(panel.locator('.video-stage.has-frame')).toBeVisible({ timeout: 30000 })
  await pause.click()
  await expect.poll(sessions).toEqual([])
  await expect.poll(() => sources.size).toBe(0)
  console.log(
    JSON.stringify({
      startMs,
      stopMs,
      ...measured,
      uiTaskMs,
      cpuSeconds,
      workingSetDeltaMiB,
      tabMiBEvery15s,
      stress,
      transports,
      errors,
    }),
  )
  expect(errors).toEqual([])
  expect(Number.isFinite(stopMs)).toBe(true)
  if (measured.tag === 'CANVAS') expect(measured.mode).toBe(jpeg ? 'jpeg' : 'avc')
  if (tcpOnly) expect(transports.every((transport) => transport === 'tcp')).toBe(true)
  expect(measured.changed).toBeGreaterThan(seconds * 3)
} catch (error) {
  console.error({
    transports,
    panel: await page
      ?.locator('.camera-player')
      .allTextContents()
      .catch(() => null),
  })
  throw error
} finally {
  clearInterval(sampler)
  if (app) await app.close().catch(() => {})
  for (const socket of sockets) socket.destroy()
  for (const source of sources) source.kill()
  server.close()
}
