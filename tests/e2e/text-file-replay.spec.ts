import { expect, test } from '@playwright/test'
import { confirmFileInput } from './support/fileInput'

const TEXT_APP = {
  id: 'text-replay-e2e',
  name: 'Text Replay',
  description: 'CSV replay',
  icon: 'grid',
  accent: '#3b82f6',
  windowIds: ['raw-messages', 'plot'],
}

const CSV_CONTENT = ['time,value', '1.0,10', '1.5,20', '2.0,30'].join('\n')
const TAG_CHECKPOINTS = [
  { tick: 0, position: 11 },
  { tick: 500, position: 18 },
  { tick: 1000, position: 25 },
  { tick: 2000, position: CSV_CONTENT.length },
]

for (const tagged of [false, true]) {
  test(`a CSV ${tagged ? 'with' : 'without'} a time-tag waits for toolbar Play`, async ({
    page,
  }) => {
    await page.addInitScript(
      ({ application, checkpoints }) => {
        localStorage.setItem('nav-tools:locale', 'en-US')
        localStorage.setItem('nav-tools:custom-applications', JSON.stringify([application]))
        localStorage.setItem('nav-tools:selected-application', application.id)
        Reflect.set(window, '__requestedNativePlayback', false)
        Reflect.set(window, 'ipcRenderer', {
          invoke: async (channel: string) => {
            if (channel === 'file-playback-checkpoints') return checkpoints
            if (channel === 'file-playback-start')
              Reflect.set(window, '__requestedNativePlayback', true)
            return undefined
          },
          send: () => undefined,
          on: () => () => undefined,
          off: () => undefined,
        })
      },
      { application: TEXT_APP, checkpoints: tagged ? TAG_CHECKPOINTS : null },
    )

    await page.clock.install()
    await page.goto(`/#app/${TEXT_APP.id}`)
    await expect(page.locator('.layout-component')).toHaveCount(TEXT_APP.windowIds.length)
    await confirmFileInput(page, 'algo.csv', CSV_CONTENT)

    const epoch = page.locator('.timeline-epoch')
    const play = page.locator('.file-timeline').getByTitle('Play', { exact: true })
    const toggle = page.locator('.toolbar .toggle-switch')
    await expect(play).toBeVisible()
    await expect(toggle).toHaveAttribute('aria-disabled', 'true')
    await expect(toggle).not.toHaveClass(/toggle-on/)

    await page.clock.fastForward(2_200)
    await expect(epoch).toHaveText('1 / 4')
    await expect(play).toBeVisible()
    await expect(page.locator('.message-content').filter({ hasText: '2.0,30' })).toHaveCount(0)
    expect(await page.evaluate(() => Reflect.get(window, '__requestedNativePlayback'))).toBe(false)

    await play.click()
    await page.clock.fastForward(2_200)
    await expect(epoch).toHaveText('4 / 4')
    await expect(page.locator('.timeline-time')).toContainText(tagged ? '00:00:02' : '00:00:01')
    const messages = page.locator('.message-content')
    await expect(messages).toHaveCount(4)
    await expect(messages.first()).toContainText('time,value')
    await expect(messages.last()).toContainText('2.0,30')
  })
}

test('a second drop stops a pending browser read and only shows the new CSV rows', async ({
  page,
}) => {
  await page.addInitScript((app) => {
    localStorage.setItem('nav-tools:locale', 'en-US')
    localStorage.setItem('nav-tools:custom-applications', JSON.stringify([app]))
    localStorage.setItem('nav-tools:selected-application', app.id)
  }, TEXT_APP)
  await page.goto(`/#app/${TEXT_APP.id}`)
  await expect(page.locator('.layout-component')).toHaveCount(TEXT_APP.windowIds.length)
  const result = await page.evaluate(async () => {
    const path = '/src/hooks/useDevice.ts'
    const flowPath = '/src/composables/flow/useFlow.ts'
    const managerPath = '/src/composables/useDataSourceManager.ts'
    const { useDevice } = await import(/* @vite-ignore */ path)
    const { useFlow } = await import(/* @vite-ignore */ flowPath)
    const { useDataSourceManager } = await import(/* @vite-ignore */ managerPath)
    useDataSourceManager().settings.file.format = 'csv'
    const drop = (name: string, text: string) => {
      const transfer = new DataTransfer()
      transfer.items.add(new File([text], name, { type: 'text/csv' }))
      return useDevice().handleDrop(new DragEvent('drop', { dataTransfer: transfer }))
    }
    let resume!: () => void, started!: () => void
    const pause = new Promise<void>((resolve) => {
      resume = resolve
    })
    const waiting = new Promise<void>((resolve) => {
      started = resolve
    })
    const original = File.prototype.slice
    let reads = 0
    File.prototype.slice = function (start, end, type) {
      const blob = original.call(this, start, end, type)
      if (this.name === 'old.csv' && (start ?? 0) > 0) {
        reads++
        const get = blob.arrayBuffer.bind(blob)
        blob.arrayBuffer = async () => {
          started()
          await pause
          return get()
        }
      }
      return blob
    }
    try {
      const old = drop('old.csv', 'time,value\r\n0,1\n' + ' '.repeat(300000) + '\n1,9')
      await waiting
      await drop('new.csv', 'time,value\r\n0,20\r\n1,30')
      resume()
      await old
      return {
        reads,
        values: [...useFlow().flowData.value.value],
        path: useDevice().globalDevice.value.path,
      }
    } finally {
      resume()
      File.prototype.slice = original
    }
  })
  expect(result).toEqual({ reads: 1, values: [20, 30], path: 'new.csv' })
  const messages = page.locator('.message-content')
  await expect(messages).toHaveCount(3)
  await expect(messages.last()).toContainText('1,30')
})
