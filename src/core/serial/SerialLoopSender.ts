export const SERIAL_LOOP_SEND_MIN_HZ = 0.1
export const SERIAL_LOOP_SEND_MAX_HZ = 100

export function validateSerialLoopFrequency(value: number): number {
  if (
    !Number.isFinite(value) ||
    value < SERIAL_LOOP_SEND_MIN_HZ ||
    value > SERIAL_LOOP_SEND_MAX_HZ
  ) {
    throw new RangeError(
      `Frequency must be between ${SERIAL_LOOP_SEND_MIN_HZ} and ${SERIAL_LOOP_SEND_MAX_HZ} Hz`,
    )
  }
  return value
}

export interface SendMetrics {
  completed: number
  failed: number
  pending: number
  hz: number
}

export class SerialLoopSender {
  private timer?: ReturnType<typeof setTimeout>
  private runId = 0
  private active = false

  get running(): boolean {
    return this.active
  }

  start(
    frequencyHz: number,
    send: () => void | Promise<void>,
    report?: (metrics: SendMetrics, error?: unknown) => void,
  ): void {
    const period = 1000 / validateSerialLoopFrequency(frequencyHz)
    this.stop()
    const id = this.runId
    const started = performance.now()
    this.active = true
    let completed = 0
    let hz = 0
    const fail = (error: unknown) => {
      if (id !== this.runId) return
      this.stop()
      report?.({ completed, failed: 1, pending: 0, hz }, error)
    }
    const tick = () => {
      if (id !== this.runId) return
      const sentAt = performance.now()
      const done = () => {
        if (id !== this.runId) return
        completed++
        const now = performance.now()
        if (completed > 1 && now > started) hz = (1000 * (completed - 1)) / (now - started)
        report?.({ completed, failed: 0, pending: 0, hz })
        this.timer = setTimeout(tick, Math.max(1, Math.round(period - (now - sentAt))))
      }
      try {
        report?.({ completed, failed: 0, pending: 1, hz })
        const result = send()
        if (result) void result.then(done, fail)
        else done()
      } catch (error) {
        fail(error)
      }
    }
    tick()
  }

  stop(): void {
    this.runId++
    this.active = false
    if (this.timer !== undefined) clearTimeout(this.timer)
    this.timer = undefined
  }
}
