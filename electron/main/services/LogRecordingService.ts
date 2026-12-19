import { open, unlink, type FileHandle } from 'node:fs/promises'

const TIME_TAG_RECORDS_OFFSET = 76

export interface LogRecordingStatus {
  state: 'recording' | 'stopped' | 'error'
  path: string
  message?: string
}

interface RecordingSender {
  isDestroyed(): boolean
  send(channel: string, ...args: unknown[]): void
}

interface RecordingSession {
  ownerId: number
  path: string
  dataHandle: FileHandle
  tagHandle: FileHandle
  sender: RecordingSender
  openedAt: number
  position: number
  tagPosition: number
  queue: Promise<void>
  positionBytes: 4 | 8
  pendingBytes: number
  pendingChunks: number
  closing?: Promise<void>
  failure?: Error
}

export function createRtklibTimeTagHeader(openTimeMs: number): Buffer {
  const header = Buffer.alloc(TIME_TAG_RECORDS_OFFSET)
  header.write('TIMETAG RTKLIB Nav-Tools', 0, 'ascii')
  header.writeUInt32LE(openTimeMs >>> 0, 60)
  header.writeUInt32LE(Math.floor(openTimeMs / 1000), 64)
  header.writeDoubleLE(0, 68)
  return header
}

export function createRtklibTimeTagRecord(
  tick: number,
  position: number,
  filePositionBytes: 4 | 8 = 4,
): Buffer {
  if (!Number.isSafeInteger(position) || position < 0) {
    throw new Error('日志文件位置无效')
  }
  if (filePositionBytes === 4 && position > 0xffffffff) {
    throw new Error('日志文件超过 RTKLIB 32 位时间戳格式的 4 GiB 限制')
  }

  const record = Buffer.alloc(4 + filePositionBytes)
  record.writeUInt32LE(tick >>> 0, 0)
  if (filePositionBytes === 4) record.writeUInt32LE(position, 4)
  else record.writeBigUInt64LE(BigInt(position), 4)
  return record
}

async function writeAll(handle: FileHandle, data: Buffer, position: number): Promise<void> {
  let offset = 0
  while (offset < data.length) {
    const { bytesWritten } = await handle.write(
      data,
      offset,
      data.length - offset,
      position + offset,
    )
    if (!bytesWritten) throw new Error('写入日志时未写入任何数据')
    offset += bytesWritten
  }
}

export class LogRecordingService {
  private readonly sessions = new Map<number, RecordingSession>()
  private readonly opening = new Map<number, Promise<{ ok: true }>>()

  constructor(private readonly now: () => number = () => performance.now()) {}

  public async start(
    ownerId: number,
    value: unknown,
    sender: RecordingSender,
    positionBytes: 4 | 8 = 4,
  ): Promise<{ ok: true }> {
    const filePath = typeof value === 'string' ? value.trim() : ''
    if (!filePath) throw new Error('日志保存路径不能为空')
    if (this.opening.has(ownerId) || this.sessions.has(ownerId)) throw new Error('已在录制日志')
    const pending = this.open(ownerId, filePath, sender, positionBytes === 8 ? 8 : 4)
    this.opening.set(ownerId, pending)
    try {
      return await pending
    } finally {
      this.opening.delete(ownerId)
    }
  }

  private async open(
    ownerId: number,
    filePath: string,
    sender: RecordingSender,
    positionBytes: 4 | 8,
  ): Promise<{ ok: true }> {
    if (sender.isDestroyed()) throw new Error('录制窗口已关闭')
    let dataHandle: FileHandle | undefined
    let tagHandle: FileHandle | undefined
    const tagPath = filePath + '.tag'
    try {
      // The native dialog confirms the chosen file only. A pre-existing sidecar
      // can belong to another capture, so reserve both names exclusively.
      dataHandle = await open(filePath, 'wx')
      tagHandle = await open(tagPath, 'wx')
      const header = createRtklibTimeTagHeader(Date.now())
      header.write(`TIMETAG RTKLIB Nav-Tools end${positionBytes * 8}`, 0, 'ascii')
      await writeAll(tagHandle, header, 0)
      if (sender.isDestroyed()) throw new Error('录制窗口已关闭')
      const session: RecordingSession = {
        ownerId,
        path: filePath,
        dataHandle,
        tagHandle,
        sender,
        positionBytes,
        openedAt: this.now(),
        position: 0,
        tagPosition: TIME_TAG_RECORDS_OFFSET,
        queue: Promise.resolve(),
        pendingBytes: 0,
        pendingChunks: 0,
      }
      this.sessions.set(ownerId, session)
      this.sendStatus(session, 'recording')
      return { ok: true }
    } catch (error) {
      this.sessions.delete(ownerId)
      // Only these newly created placeholders can reach this path, before any data is accepted.
      if (tagHandle) {
        await tagHandle.close().catch(() => undefined)
        await unlink(tagPath).catch(() => undefined)
      }
      if (dataHandle) {
        await dataHandle.close().catch(() => undefined)
        await unlink(filePath).catch(() => undefined)
      }
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST')
        throw new Error('日志或同名 .tag 已存在，请选择新文件名')
      throw error
    }
  }

  public write(ownerId: number, value: string | Uint8Array): void {
    const session = this.sessions.get(ownerId)
    if (!session || session.closing || session.failure || !value.length) return
    const tick = Math.max(0, Math.round(this.now() - session.openedAt))
    const data = typeof value === 'string' ? Buffer.from(value, 'utf8') : Buffer.from(value)
    if (session.pendingBytes + data.length > 16 * 1024 * 1024 || session.pendingChunks >= 16384) {
      // Flush the accepted prefix. Never silently drop frames or exhaust memory on a stalled disk.
      void this.finish(session, true, new Error('日志写入积压，录制已停止，请检查磁盘'))
      return
    }

    session.pendingBytes += data.length
    session.pendingChunks++
    session.queue = session.queue.then(async () => {
      if (session.failure) return
      try {
        if (tick > 0xffffffff) throw new Error('录制时间超过时间标签可表示的范围')
        const end = session.position + data.length
        const record = createRtklibTimeTagRecord(tick, end, session.positionBytes)
        await writeAll(session.dataHandle, data, session.position)
        await writeAll(session.tagHandle, record, session.tagPosition)
        session.position = end
        session.tagPosition += record.length
      } catch (error) {
        session.failure = error instanceof Error ? error : new Error(String(error))
        void this.finish(session, true)
      } finally {
        session.pendingBytes -= data.length
        session.pendingChunks--
      }
    })
  }

  public async stop(ownerId: number, notify = true): Promise<void> {
    const pending = this.opening.get(ownerId)
    if (pending) await pending.catch(() => undefined)
    const session = this.sessions.get(ownerId)
    if (session) await this.finish(session, notify)
  }

  public async stopAll(): Promise<void> {
    const owners = new Set([...this.opening.keys(), ...this.sessions.keys()])
    await Promise.all([...owners].map((ownerId) => this.stop(ownerId, false)))
  }

  private finish(session: RecordingSession, notify: boolean, failure?: Error): Promise<void> {
    return (session.closing ??= session.queue.then(async () => {
      const results = await Promise.allSettled([
        session.dataHandle.close(),
        session.tagHandle.close(),
      ])
      this.sessions.delete(session.ownerId)
      const rejected = results.find((result) => result.status === 'rejected')
      const error =
        session.failure ?? failure ?? (rejected ? new Error(String(rejected.reason)) : undefined)
      if (error) this.sendStatus(session, 'error', error.message)
      else if (notify) this.sendStatus(session, 'stopped')
    }))
  }

  private sendStatus(
    session: RecordingSession,
    state: LogRecordingStatus['state'],
    message?: string,
  ): void {
    if (session.sender.isDestroyed()) return
    session.sender.send('log-recording-status', {
      state,
      path: session.path,
      message,
    } satisfies LogRecordingStatus)
  }
}
