import { it, expect, vi, afterEach } from 'vitest'
import { ShutdownCoordinator } from '../../electron/main/services/ShutdownCoordinator'
afterEach(() => vi.useRealTimers())
it('holds quit until the final write and shutdown tasks complete exactly once', async () => {
  const quit = vi.fn(),
    preventDefault = vi.fn(),
    report = vi.fn()
  let release!: () => void
  const slow = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        release = resolve
      }),
  )
  const coordinator = new ShutdownCoordinator(
    {
      log: slow,
      other() {
        throw new Error('mock')
      },
    },
    1000,
    report,
  )
  coordinator.beforeQuit({ preventDefault }, quit)
  coordinator.beforeQuit({ preventDefault }, quit)
  expect(quit).not.toHaveBeenCalled()
  expect(slow).toHaveBeenCalledTimes(1)
  release()
  await coordinator.run()
  expect(quit).toHaveBeenCalledOnce()
  coordinator.beforeQuit({ preventDefault }, quit)
  expect(preventDefault).toHaveBeenCalledTimes(2)
  expect(report).toHaveBeenCalledOnce()
})
it('reports the stalled handle and allows exit at deadline', async () => {
  vi.useFakeTimers()
  const report = vi.fn(),
    quit = vi.fn()
  const coordinator = new ShutdownCoordinator(
    { native: () => new Promise(() => {}), log: async () => {} },
    100,
    report,
  )
  coordinator.beforeQuit({ preventDefault: vi.fn() }, quit)
  await vi.advanceTimersByTimeAsync(100)
  expect(report).toHaveBeenCalledWith(expect.stringMatching(/native$/))
  expect(quit).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})
