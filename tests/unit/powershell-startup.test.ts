import type { IPty } from 'node-pty'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  POWERSHELL_PROMPT_INTEGRATION,
  POWERSHELL_STARTUP_GRACE_MS,
  TerminalService,
} from '../../electron/main/services/TerminalService'
import { createNodeTerminalServiceHost } from '../../electron/main/services/TerminalServiceHost'
import type { TerminalCreateRequest, TerminalStatusEvent } from '@/core/terminal/TerminalTypes'

function setupTerminal() {
  const statuses: TerminalStatusEvent[] = []
  let onData: (data: string) => void = () => undefined
  let onExit: (event: { exitCode: number }) => void = () => undefined
  const kill = vi.fn()
  const processHandle = {
    onData: (handler: typeof onData) => {
      onData = handler
    },
    onExit: (handler: typeof onExit) => {
      onExit = handler
    },
    kill,
  } as unknown as IPty
  const spawnPty = vi.fn(() => processHandle)
  const service = new TerminalService(
    'C:\\data',
    (channel, payload) => {
      if (channel === 'terminal-status') statuses.push(payload as TerminalStatusEvent)
    },
    { ...createNodeTerminalServiceHost(), platform: 'win32', spawnPty },
  )
  return {
    service,
    spawnPty,
    statuses,
    kill,
    emitData: (data: string) => onData(data),
    emitExit: (exitCode: number) => onExit({ exitCode }),
  }
}

const request = {
  kind: 'local',
  localShell: 'powershell',
  cols: 80,
  rows: 24,
} satisfies TerminalCreateRequest

describe('PowerShell startup', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('skips the personal profile by default and waits for the first prompt', async () => {
    const { service, spawnPty, emitData, statuses } = setupTerminal()
    const session = await service.create(request)
    expect(session.status).toBe('connecting')
    expect(spawnPty).toHaveBeenCalledWith(
      'powershell.exe',
      ['-NoLogo', '-NoExit', '-NoProfile', '-Command', POWERSHELL_PROMPT_INTEGRATION],
      expect.anything(),
    )

    emitData('\x1b[?9001hprofile output\r\n\x1b]133;D;0\x07\x1b]13')
    expect(service.attach(session.id)?.status).toBe('connecting')
    emitData('3;A\x07PS C:\\> ')
    vi.advanceTimersByTime(POWERSHELL_STARTUP_GRACE_MS)
    expect(service.attach(session.id)).toMatchObject({ status: 'ready' })
    expect(statuses.map((event) => event.session.status)).toEqual(['connecting', 'ready'])
    await service.close(session.id)
  })

  it('keeps a slow opted-in session running and clears the delay once it is ready', async () => {
    const { service, spawnPty, emitData, statuses } = setupTerminal()
    const session = await service.create({ ...request, loadPowerShellProfile: true })
    expect(spawnPty).toHaveBeenCalledWith(
      'powershell.exe',
      ['-NoLogo', '-NoExit', '-Command', POWERSHELL_PROMPT_INTEGRATION],
      expect.anything(),
    )

    vi.advanceTimersByTime(POWERSHELL_STARTUP_GRACE_MS)
    expect(statuses.at(-1)?.session).toMatchObject({ status: 'connecting', startupDelayed: true })
    expect(service.attach(session.id)?.startupDelayed).toBe(true)
    emitData('\x1b]133;A\x1b')
    expect(service.attach(session.id)?.status).toBe('connecting')
    emitData('\\PS C:\\> ')
    expect(statuses.at(-1)?.session.status).toBe('ready')
    expect(service.attach(session.id)?.startupDelayed).toBeUndefined()
    await service.close(session.id)
  })

  it('cancels the startup timer when a session closes or exits before the first prompt', async () => {
    const stopped = setupTerminal()
    const session = await stopped.service.create(request)
    await stopped.service.close(session.id)
    expect(stopped.kill).toHaveBeenCalledOnce()
    expect(stopped.service.attach(session.id)).toBeUndefined()

    const exited = setupTerminal()
    const other = await exited.service.create(request)
    exited.emitExit(1)
    vi.advanceTimersByTime(POWERSHELL_STARTUP_GRACE_MS)
    expect(stopped.statuses).toHaveLength(1)
    expect(exited.statuses).toHaveLength(2)
    expect(exited.service.attach(other.id)).toMatchObject({ status: 'error' })
  })
})
