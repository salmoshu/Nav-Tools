/** Native reads can precede the open IPC response. Buffer just the handshake,
 * then release only events belonging to the newly acknowledged connection. */
export class ConnectionInbox {
  private opening = false
  private connectionId?: number
  private queue: Array<{ id: number; deliver: () => void }> = []
  private size = 0
  private overflow = false

  begin() {
    this.reset()
    this.opening = true
  }
  reset() {
    this.opening = false
    this.connectionId = undefined
    this.size = 0
    this.queue = []
    this.overflow = false
  }
  receive(id: unknown, bytes: number, deliver: () => void) {
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) return
    if (this.connectionId === id) {
      deliver()
      return
    }
    if (!this.opening) return
    // Disconnection notices take precedence even if a fast producer has filled the queue.
    if (bytes > 0 && (this.size + bytes > 4 * 1024 ** 2 || this.queue.length >= 4096)) {
      this.overflow = true
      return
    }
    this.queue.push({ id, deliver })
    this.size += bytes
  }
  activate(connectionId: number) {
    if (!this.opening) return false
    const pending = this.queue,
      overflow = this.overflow
    this.reset()
    this.connectionId = connectionId
    for (const event of pending) if (event.id === this.connectionId) event.deliver()
    return overflow
  }
}

export function requireConnectionId(result: unknown): number {
  const id = (result as { connectionId?: number } | undefined)?.connectionId
  if (!id || !Number.isSafeInteger(id) || id < 1) throw new Error('连接未返回有效编号')
  return id
}
