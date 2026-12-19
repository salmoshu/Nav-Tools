import { expect, test } from '@playwright/test'

for (const pending of [false, true]) {
  test(`switches COM17 → TCP → COM17 with the serial open ${pending ? 'pending' : 'completed'}`, async ({
    page,
  }) => {
    await page.addInitScript((holdOpen) => {
      const trace: string[] = []
      let serialOpen = false
      let tcpOpen = false
      let request: string | undefined
      let cancelOpen: ((error: Error) => void) | undefined
      Reflect.set(window, '__sourceTrace', trace)
      Reflect.set(window, 'ipcRenderer', {
        on() {},
        off() {},
        send() {},
        async invoke(
          channel: string,
          options: { path?: string } | string,
          _format: string,
          token: string,
        ) {
          if (channel === 'serial-connect-cancel') {
            if (!request || options !== request) throw new Error('Wrong serial request')
            trace.push('cancel:COM17')
            cancelOpen?.(new Error('Cancelled'))
            return
          }
          if (typeof options === 'string') return
          if (channel === 'open-serial-port') {
            trace.push(`open:${options.path}`)
            if (serialOpen || tcpOpen) throw new Error('Port already open')
            if (holdOpen) {
              holdOpen = false
              request = token
              await new Promise<void>((_resolve, reject) => (cancelOpen = reject))
            }
            serialOpen = true
            return { connectionId: 1 }
          }
          if (channel === 'close-serial-port') {
            trace.push(`close:${options.path}`)
            if (!serialOpen) throw new Error('Close arrived before the handle opened')
            await new Promise((resolve) => setTimeout(resolve, 50))
            serialOpen = false
          }
          if (channel === 'open-network-connection') {
            trace.push('open:TCP')
            if (serialOpen) throw new Error('Serial handle leaked across source switch')
            tcpOpen = true
            return { connectionId: 2 }
          }
          if (channel === 'close-network-connection') {
            trace.push('close:TCP')
            await new Promise((resolve) => setTimeout(resolve, 50))
            tcpOpen = false
          }
        },
      })
    }, pending)
    await page.goto('/#app/serial')
    await expect(page.locator('.flow-console-virtual')).toBeVisible()
    const state = () =>
      page.evaluate(async () => {
        const { useDevice } = await import('/src/hooks/useDevice.ts')
        const { type, connected, connecting } = useDevice().globalDevice.value
        return { type, connected, connecting }
      })
    await page.evaluate(async () => {
      const { useDevice } = await import('/src/hooks/useDevice.ts')
      const device = useDevice()
      device.activeTab.value = 'serial'
      device.serialPort.value = 'USB-SERIAL (COM17)'
      device.serialBaudRate.value = '115200'
      await device.handleInputSubmit()
    })
    if (pending) {
      await expect.poll(state).toMatchObject({ type: 'serial', connecting: true })
    } else {
      await expect.poll(state).toMatchObject({ type: 'serial', connected: true })
    }
    await page.evaluate(async () => {
      const { useDevice } = await import('/src/hooks/useDevice.ts')
      const device = useDevice()
      device.activeTab.value = 'network'
      device.networkProtocol.value = 'tcp'
      device.networkIp.value = '127.0.0.1'
      device.networkPort.value = '9001'
      Reflect.set(window, '__switchSource', device.handleInputSubmit())
    })
    // The native open deliberately never succeeds. A source switch has to cancel it.
    await page.evaluate(() => Reflect.get(window, '__switchSource'))
    await expect.poll(state).toMatchObject({ type: 'network', connected: true })
    await page.evaluate(async () => {
      const { useDevice } = await import('/src/hooks/useDevice.ts')
      const device = useDevice()
      device.activeTab.value = 'serial'
      await device.handleInputSubmit()
    })
    await expect.poll(state).toMatchObject({ type: 'serial', connected: true })
    expect(await page.evaluate(() => Reflect.get(window, '__sourceTrace'))).toEqual([
      'open:COM17',
      pending ? 'cancel:COM17' : 'close:COM17',
      'open:TCP',
      'close:TCP',
      'open:COM17',
    ])
    await expect(page.locator('.el-message--success')).toHaveCount(0)
  })
}

test('supports a scrollable port list, 12800 baud, control lines and loop sending', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('nav-tools:locale', 'en-US')
    localStorage.setItem(
      'nav-tools:custom-applications',
      JSON.stringify([
        {
          id: 'serial-e2e',
          name: 'Serial E2E',
          description: 'Serial connection integration coverage',
          icon: 'serial',
          accent: '#1783ff',
          windowIds: ['raw-messages'],
        },
      ]),
    )
    localStorage.setItem('nav-tools:selected-application', 'serial-e2e')
    const listeners = new Map<string, Set<(...args: unknown[]) => void>>()
    Reflect.set(window, '__serialOptions', [])
    Reflect.set(window, '__sent', [])
    Reflect.set(window, 'ipcRenderer', {
      on(channel: string, listener: (...args: unknown[]) => void) {
        const entries = listeners.get(channel) ?? new Set()
        entries.add(listener)
        listeners.set(channel, entries)
      },
      off(channel: string, listener: (...args: unknown[]) => void) {
        listeners.get(channel)?.delete(listener)
      },
      invoke: async (channel: string, options: unknown) => {
        if (channel === 'search-serial-ports') {
          return Array.from({ length: 40 }, (_, index) => `USB-SERIAL (COM${index + 1})`)
        }
        if (channel === 'open-serial-port') {
          Reflect.get(window, '__serialOptions').push(options)
          return { connectionId: 42 }
        }
        if (channel === 'send-data-chunk') Reflect.get(window, '__sent').push(options)
        return undefined
      },
      send() {},
    })
  })

  await page.goto('/#app/serial-e2e')
  await expect(page.locator('.flow-console-virtual')).toBeVisible()
  await page.getByTitle('Input', { exact: true }).click()
  const dialog = page.locator('.data-input-dialog')
  await expect(dialog).toBeVisible()
  await page.getByRole('tab', { name: /Serial Port/ }).click()
  await dialog.locator('#pane-serial .el-select').first().click()

  const dropdown = page.locator('body .el-popper.serial-port-dropdown')
  await expect(dropdown).toBeVisible()
  expect(
    Number(await dropdown.evaluate((element) => getComputedStyle(element).zIndex)),
  ).toBeGreaterThan(8000)
  const list = dropdown.locator('.el-select-dropdown__wrap')
  await expect(list).toHaveCSS('overflow-y', 'auto')
  expect(await list.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true)
  await list.evaluate((element) => {
    element.scrollTop = element.scrollHeight
  })
  await dropdown.getByRole('option', { name: 'USB-SERIAL (COM40)', exact: true }).click()

  const baud = dialog.locator('#pane-serial .el-select').nth(1)
  await baud.click()
  await page.getByRole('option', { name: '12800', exact: true }).click()
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const { useDevice } = await import('/src/hooks/useDevice.ts')
        return useDevice().serialBaudRate.value
      }),
    )
    .toBe('12800')
  await dialog.getByText('Show full serial parameters', { exact: true }).click()
  await dialog.locator('.serial-signal-options').getByText('RTS', { exact: true }).click()
  await dialog.locator('.serial-signal-options').getByText('DTR', { exact: true }).click()
  await dialog.getByRole('button', { name: 'OK', exact: true }).click()
  await expect(dialog).toBeHidden()
  expect(await page.evaluate(() => Reflect.get(window, '__serialOptions')[0])).toMatchObject({
    path: 'COM40',
    baudRate: 12800,
    rts: true,
    dtr: false,
  })

  await page.getByLabel('Enter ASCII data', { exact: true }).fill('AA')
  await page.locator('.loop-send-button').click()
  const frequency = page.locator('.loop-frequency-row input')
  await frequency.fill('2')
  await frequency.press('Tab')
  await page
    .locator('.loop-send-settings')
    .getByRole('button', { name: 'Start loop', exact: true })
    .click()
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, '__sent').length))
    .toBeGreaterThan(1)
  await page
    .locator('.loop-send-settings')
    .getByRole('button', { name: 'Stop loop', exact: true })
    .click()
  const stoppedCount = await page.evaluate(() => Reflect.get(window, '__sent').length)
  await page.waitForTimeout(600)
  expect(await page.evaluate(() => Reflect.get(window, '__sent').length)).toBe(stoppedCount)
  expect(
    await page.evaluate(() =>
      Reflect.get(window, '__sent').every(
        (entry) =>
          entry.connectionId === 42 &&
          entry.transport === 'serial' &&
          entry.format === 'ascii' &&
          entry.data.startsWith('AA'),
      ),
    ),
  ).toBe(true)

  await page
    .locator('.loop-send-settings')
    .getByRole('button', { name: 'Start loop', exact: true })
    .click()
  await page.evaluate(async () => {
    const { useDevice } = await import('/src/hooks/useDevice.ts')
    useDevice().closeCurrDevice()
  })
  const disconnectedCount = await page.evaluate(() => Reflect.get(window, '__sent').length)
  await page.waitForTimeout(600)
  expect(await page.evaluate(() => Reflect.get(window, '__sent').length)).toBe(disconnectedCount)
  await expect(page.locator('.loop-send-button')).toHaveCount(0)
  await expect(page.locator('.message-input input')).toBeDisabled()
})
