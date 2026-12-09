import { expect, test } from '@playwright/test'
import type {
  TerminalCreateRequest,
  TerminalSessionInfo,
} from '../../src/core/terminal/TerminalTypes'

interface StartupHarness {
  calls: TerminalCreateRequest[]
  closed: string[]
  delayProfileStartup(): void
}

test('keeps a slow personal profile visible and can restart in fast mode', async ({ page }) => {
  await page.addInitScript(() => {
    const id = 'terminal-powershell-startup'
    localStorage.setItem('nav-tools:locale', 'en-US')
    localStorage.setItem('nav-tools:selected-application', id)
    localStorage.setItem(
      'nav-tools:custom-applications',
      JSON.stringify([
        {
          id,
          name: 'PowerShell startup',
          description: 'PowerShell startup regression test',
          icon: 'terminal',
          accent: '#3b82f6',
          windowIds: ['terminal'],
        },
      ]),
    )

    const sessions = new Map<string, TerminalSessionInfo>()
    const listeners = new Set<
      (_event: unknown, payload: { session: TerminalSessionInfo }) => void
    >()
    const calls: TerminalCreateRequest[] = []
    const closed: string[] = []
    function publish(session: TerminalSessionInfo) {
      sessions.set(session.id, session)
      for (const listener of listeners) listener(null, { session })
    }
    const harness: StartupHarness = {
      calls,
      closed,
      delayProfileStartup() {
        const session = sessions.get('profile')
        if (session) publish({ ...session, startupDelayed: true })
      },
    }
    Object.defineProperty(window, '__powerShellStartup', { value: harness })
    Object.defineProperty(window, 'ipcRenderer', {
      configurable: true,
      value: {
        on: (channel: string, listener: Parameters<typeof listeners.add>[0]) => {
          if (channel === 'terminal-status') listeners.add(listener)
        },
        off: (channel: string, listener: Parameters<typeof listeners.delete>[0]) => {
          if (channel === 'terminal-status') listeners.delete(listener)
        },
        send: () => undefined,
        invoke: async (channel: string, payload: unknown) => {
          if (channel === 'terminal-session-list' || channel === 'terminal-ssh-config-list')
            return []
          if (channel === 'terminal-capabilities')
            return {
              platform: 'win32',
              localShells: [
                { kind: 'powershell', label: 'PowerShell', executable: 'powershell.exe' },
              ],
              wslDistros: [],
              sshAvailable: false,
            }
          if (channel === 'terminal-session-create') {
            const request = payload as TerminalCreateRequest
            calls.push(request)
            const session: TerminalSessionInfo = {
              id: request.loadPowerShellProfile ? 'profile' : 'fast',
              kind: 'local',
              title: 'PowerShell',
              status: 'connecting',
            }
            // A fast prompt can be delivered before the renderer receives the create response.
            publish(request.loadPowerShellProfile ? session : { ...session, status: 'ready' })
            return session
          }
          if (channel === 'terminal-session-attach') return sessions.get(payload as string)
          if (channel === 'terminal-session-close') {
            sessions.delete(payload as string)
            closed.push(payload as string)
          }
        },
      },
    })
  })
  await page.goto('/#app/terminal-powershell-startup')
  const loadProfile = page.getByRole('checkbox', { name: /Load your PowerShell profile/ })
  const shell = page.getByRole('button', { name: /^PowerShell/ })
  await expect(loadProfile).not.toBeChecked()
  await expect(shell).toContainText('Fast startup')
  await page.getByText('Load your PowerShell profile (e.g. Conda)', { exact: true }).click()
  await expect(loadProfile).toBeChecked()
  await shell.click()

  const startup = page.locator('.session-startup')
  await expect(startup).toContainText('Starting PowerShell')
  await page.evaluate(() => {
    ;(
      window as unknown as { __powerShellStartup: StartupHarness }
    ).__powerShellStartup.delayProfileStartup()
  })
  await expect(startup).toContainText('taking longer')
  await startup.getByRole('button', { name: 'Keep waiting' }).click()
  await expect(startup).toContainText('Starting PowerShell')
  await startup.getByRole('button', { name: 'Retry without profile' }).click()

  await expect(startup).toHaveCount(0)
  await expect(page.locator('.tab-leading.ready')).toBeVisible()
  const outcome = await page.evaluate(() => {
    const { calls, closed } = (window as unknown as { __powerShellStartup: StartupHarness })
      .__powerShellStartup
    return { calls, closed }
  })
  expect(outcome.calls).toMatchObject([
    { localShell: 'powershell', loadPowerShellProfile: true },
    { localShell: 'powershell', loadPowerShellProfile: false },
  ])
  expect(outcome.closed).toEqual(['profile'])
})
