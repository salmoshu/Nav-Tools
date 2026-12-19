type Cleanup = () => Promise<unknown> | void

/** A single drain for normal quit and updater restart. One rejected task must not
 * prevent other resources from flushing. The deadline also covers a stuck native handle. */
export class ShutdownCoordinator {
  private draining?: Promise<void>
  private completed = false
  constructor(
    private readonly tasks: Record<string, Cleanup>,
    private readonly timeoutMs = 10_000,
    private readonly report: (message: string, reason?: unknown) => void = console.warn,
  ) {}

  run(): Promise<void> {
    return (this.draining ??= this.drain())
  }

  beforeQuit(event: { preventDefault(): void }, quit: () => void) {
    if (this.completed) return
    event.preventDefault()
    if (this.draining) return
    void this.run().then(quit)
  }

  private async drain() {
    const pending = new Set(Object.keys(this.tasks))
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        this.report('退出清理超时，未完成 ' + [...pending].join('、'))
        resolve()
      }, this.timeoutMs)
    })
    const completed = Promise.all(
      Object.entries(this.tasks).map(async ([name, task]) => {
        try {
          await task()
        } catch (error) {
          this.report('退出清理失败 ' + name, error)
        } finally {
          pending.delete(name)
        }
      }),
    )
    try {
      await Promise.race([completed, timeout])
    } finally {
      clearTimeout(timer)
      this.completed = true
    }
  }
}
