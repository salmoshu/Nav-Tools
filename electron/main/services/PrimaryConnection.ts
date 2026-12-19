import type { WebContents } from 'electron'

export type Transport = 'serial' | 'network'

export interface PrimarySession {
  readonly owner: WebContents
  readonly connectionId: number
  readonly transport: Transport
  readonly path: string
  readonly openToken?: string
  onNavigation(event: { isMainFrame: boolean; isSameDocument: boolean }): void
  ready: boolean
  opening?: Promise<unknown>
  closing?: Promise<void>
  onDestroyed(): void
}

/** Reserve before the first await. A closing handle still owns the link until native teardown finishes. */
export class PrimaryConnection {
  private nextId = 0
  private session?: PrimarySession
  private quitting = false

  constructor(
    private readonly stop: (session: PrimarySession) => Promise<void>,
    private readonly cancelOpen: (session: PrimarySession) => void,
  ) {}

  get current(): PrimarySession | undefined {
    const value = this.session
    return value && !value.closing && !value.owner.isDestroyed() ? value : undefined
  }

  async open(
    owner: WebContents,
    transport: Transport,
    path: string,
    connect: (session: PrimarySession) => Promise<unknown>,
    openToken?: string,
  ): Promise<{ connectionId: number }> {
    if (this.session?.closing) await this.session.closing
    if (this.quitting || owner.isDestroyed()) throw new Error('窗口正在关闭')
    if (this.session) throw new Error(`主连接 ${this.session.path} 已被占用，请先在原窗口断开`)
    const session: PrimarySession = {
      owner,
      transport,
      path,
      openToken,
      connectionId: ++this.nextId,
      ready: false,
      onDestroyed: () => this.disconnected(session),
      onNavigation: ({ isMainFrame, isSameDocument }) => {
        if (isMainFrame && !isSameDocument) this.disconnected(session)
      },
    }
    this.session = session
    owner.on('did-start-navigation', session.onNavigation)
    owner.once('destroyed', session.onDestroyed)
    owner.once('render-process-gone', session.onDestroyed)
    try {
      session.opening = connect(session)
      await session.opening
      if (this.current !== session) throw new Error('连接已取消')
      session.ready = true
      return { connectionId: session.connectionId }
    } catch (error) {
      await this.close(session)
      throw error
    }
  }

  require(owner: WebContents, transport: Transport, connectionId: number): PrimarySession {
    const active = this.current
    if (
      !active?.ready ||
      active.owner.id !== owner.id ||
      active.transport !== transport ||
      active.connectionId !== connectionId
    )
      throw new Error('连接已更改或不属于当前窗口')
    return active
  }

  disconnected(session: PrimarySession): void {
    void this.close(session).catch((error) => console.error('释放设备失败', error))
  }

  close(session: PrimarySession): Promise<void> {
    if (this.session !== session) return Promise.resolve()
    if (session.closing) return session.closing
    session.closing = Promise.resolve()
      .then(async () => {
        if (!session.ready) this.cancelOpen(session)
        await session.opening?.catch(() => undefined)
        await this.stop(session)
        session.owner.removeListener('did-start-navigation', session.onNavigation)
        session.owner.removeListener('destroyed', session.onDestroyed)
        session.owner.removeListener('render-process-gone', session.onDestroyed)
        if (this.session === session) this.session = undefined
      })
      .catch((error) => {
        // Keep the reservation on a failed native close. The owner can retry.
        session.closing = undefined
        throw error
      })
    return session.closing
  }

  async shutdown(): Promise<void> {
    this.quitting = true
    if (this.session) await this.close(this.session)
  }
}
