import { spawn, type ChildProcess } from 'node:child_process'
import type { MessagePortMain } from 'electron'
import type {
  CameraStreamConnection,
  CameraStreamReply,
} from '../../../src/core/camera/CameraStreamProtocol'

export type CameraStreamStatus = 'connecting' | 'playing' | 'stopped' | 'error'
type RtspTransport = 'udp' | 'tcp'
type StreamMode = CameraStreamConnection['mode']

export interface CameraStreamTarget {
  isDestroyed(): boolean
  send(channel: string, payload: unknown): void
  openPort(connection: CameraStreamConnection): MessagePortMain
}

interface CameraStreamSession extends CameraStreamConnection {
  process: ChildProcess
  port: MessagePortMain
  target: CameraStreamTarget
  url: string
  transport: RtspTransport
  errorOutput: string
  presented: boolean
  lastDataAt: number
  inFlight: number
  watchdog?: ReturnType<typeof setTimeout>
}

export interface CameraStreamStartResult {
  ok: boolean
  message?: string
}

const MAX_IN_FLIGHT = 4
const WATCHDOG_MS = 10_000

function ffmpegArgs(url: string, transport: RtspTransport, mode: StreamMode): string[] {
  const input = [
    '-hide_banner',
    '-loglevel',
    'warning',
    '-nostdin',
    '-rtsp_transport',
    transport,
    '-fflags',
    '+genpts+discardcorrupt',
    '-analyzeduration',
    '150000',
    '-probesize',
    '524288',
    '-threads',
    '2',
    '-i',
    url,
    '-map',
    '0:v:0',
    '-an',
  ]
  if (mode === 'avc') {
    // Only remux. Keep native resolution and frame rate; no decode or JPEG encode.
    return [
      ...input,
      '-c:v',
      'copy',
      '-f',
      'flv',
      '-flvflags',
      'no_duration_filesize+no_metadata',
      '-flush_packets',
      '1',
      'pipe:1',
    ]
  }
  return [
    ...input,
    '-filter_threads',
    '1',
    '-vf',
    "fps=15,scale=w='min(1280,iw)':h='min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
    '-threads',
    '2',
    '-q:v',
    '4',
    '-c:v',
    'mjpeg',
    '-f',
    'image2pipe',
    '-flush_packets',
    '1',
    'pipe:1',
  ]
}

export class CameraStreamService {
  private readonly sessions = new Map<number, CameraStreamSession>()
  private nextSessionId = 0

  public constructor(private readonly ffmpegExecutable: string) {}

  public start(id: number, rawUrl: unknown, target: CameraStreamTarget): CameraStreamStartResult {
    const validation = validateRtspUrl(rawUrl)
    if (!validation.ok) return validation
    this.stop(id)
    this.attempt(id, validation.url!, target, 'udp', 'avc')
    return { ok: true }
  }

  private attempt(
    id: number,
    url: string,
    target: CameraStreamTarget,
    transport: RtspTransport,
    mode: StreamMode,
  ): void {
    const sessionId = ++this.nextSessionId
    target.send('camera-stream-status', {
      sessionId,
      status: 'connecting',
      message: '正在连接相机…',
    })
    const port = target.openPort({ sessionId, mode })
    const process = spawn(this.ffmpegExecutable, ffmpegArgs(url, transport, mode), {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const session: CameraStreamSession = {
      sessionId,
      mode,
      process,
      port,
      target,
      url,
      transport,
      errorOutput: '',
      presented: false,
      lastDataAt: -Infinity,
      inFlight: 0,
    }
    this.sessions.set(id, session)
    const current = () => this.sessions.get(id) === session

    // A busy network socket is not proof of playback. Only a frame reaching the
    // canvas refreshes this timeout, including after playback has already started.
    session.watchdog = setTimeout(() => {
      if (!current()) return
      const receiving = Date.now() - session.lastDataAt < 3000 || session.inFlight === MAX_IN_FLIGHT
      this.retryOrFail(id, session, '视频画面超时', receiving)
    }, WATCHDOG_MS)

    port.on('message', ({ data }: { data: CameraStreamReply }) => {
      if (!current()) return
      if (data === 'consumed' && session.inFlight > 0) {
        if (session.inFlight-- === MAX_IN_FLIGHT) process.stdout?.resume()
      } else if (data === 'presented') {
        session.watchdog?.refresh()
        if (!session.presented) {
          session.presented = true
          this.sendStatus(session, 'playing', '直播中')
        }
      } else if (data === 'unsupported' || data === 'failed') {
        this.retryOrFail(id, session, '视频解码失败', true)
      }
    })
    port.on('close', () => {
      if (current()) this.stop(id)
    })
    port.start()

    // Transfer stdout straight to the worker. Never queue an unbounded stream
    // in Electron, and never discard arbitrary bytes from an inter-frame codec.
    process.stdout?.on('data', (chunk: Buffer) => {
      if (!current()) return
      if (target.isDestroyed()) return this.stop(id)
      session.lastDataAt = Date.now()
      if (++session.inFlight === MAX_IN_FLIGHT) process.stdout?.pause()
      port.postMessage(chunk)
    })
    process.stderr?.on('data', (chunk: Buffer) => {
      session.errorOutput = (session.errorOutput + chunk.toString('utf8')).slice(-3000)
    })

    process.on('error', (error) => {
      if (!current()) return
      this.dispose(id, session)
      this.sendStatus(session, 'error', formatProcessError(error.message, this.ffmpegExecutable))
    })
    process.on('close', (code) => {
      if (!current()) return
      const output = session.errorOutput
      const unsupported =
        /not supported|not compatible|write header|\[flv @|muxer does not support/i.test(output)
      const detail =
        cleanFfmpegError(output) || `视频流已断开${code === null ? '' : `（FFmpeg ${code}）`}`
      this.retryOrFail(id, session, detail, unsupported)
    })
  }

  private retryOrFail(
    id: number,
    session: CameraStreamSession,
    message: string,
    decodeFailure: boolean,
  ): void {
    this.dispose(id, session)
    if (session.target.isDestroyed()) return
    if (decodeFailure && session.mode === 'avc') {
      this.attempt(id, session.url, session.target, session.transport, 'jpeg')
    } else if (!session.presented && session.transport === 'udp') {
      this.attempt(id, session.url, session.target, 'tcp', session.mode)
    } else {
      this.sendStatus(session, 'error', message)
    }
  }

  public listActive(): Array<{
    url: string
    ownerWindowId: number
    status: 'connecting' | 'playing'
  }> {
    return [...this.sessions].map(([ownerWindowId, session]) => ({
      url: session.url,
      ownerWindowId,
      status: session.presented ? 'playing' : 'connecting',
    }))
  }

  private dispose(id: number, session: CameraStreamSession): void {
    this.sessions.delete(id)
    clearTimeout(session.watchdog)
    session.port.close()
    if (!session.process.killed && session.process.exitCode == null) {
      try {
        session.process.kill()
      } catch (error) {
        if ((error as { code?: string }).code !== 'EINVAL') throw error
      }
    }
  }

  public stop(id: number): void {
    const session = this.sessions.get(id)
    if (!session) return
    this.dispose(id, session)
    this.sendStatus(session, 'stopped', '已停止')
  }

  public stopAll(): void {
    for (const id of [...this.sessions.keys()]) this.stop(id)
  }

  private sendStatus(
    session: CameraStreamSession,
    status: CameraStreamStatus,
    message: string,
  ): void {
    if (!session.target.isDestroyed()) {
      session.target.send('camera-stream-status', { sessionId: session.sessionId, status, message })
    }
  }
}

export function validateRtspUrl(rawUrl: unknown): CameraStreamStartResult & { url?: string } {
  if (typeof rawUrl !== 'string' || rawUrl.length > 2048) {
    return { ok: false, message: '请输入有效的 RTSP 地址' }
  }

  try {
    const url = new URL(rawUrl.trim())
    if (url.protocol !== 'rtsp:' || !url.hostname) {
      return { ok: false, message: '地址必须以 rtsp:// 开头' }
    }
    return { ok: true, url: url.toString() }
  } catch {
    return { ok: false, message: 'RTSP 地址格式不正确' }
  }
}

function cleanFfmpegError(output: string): string {
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  // 跳过 "Error number -135 occurred"、"Error opening input file..." 这类无信息量的包装行,取其前的具体原因
  const informative = [...lines]
    .reverse()
    .find((line) => !/^Error (number|opening input)/i.test(line))
  const message = informative ?? lines.at(-1) ?? ''
  return message.length > 220 ? `${message.slice(0, 217)}…` : message
}

function formatProcessError(message: string, executable: string): string {
  if (/ENOENT/i.test(message)) {
    return `未找到 FFmpeg：${executable}`
  }
  return `无法启动视频解码器：${message}`
}
