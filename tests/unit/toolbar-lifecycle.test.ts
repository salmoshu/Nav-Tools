import { createApp, h, nextTick, ref, type VNode } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { nearestToolbarEdge, useToolbarDock } from '@/composables/useToolbarDock'
import { useDataInputFocus } from '@/composables/useDataInputFocus'

function testApp(setup: () => () => VNode) {
  return createApp({ setup })
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

it('previews the closest docking edge relative to the title bar and cancels outside the threshold', () => {
  const screen = { width: 800, height: 600, top: 32 }
  expect(nearestToolbarEdge(12, 35, screen)).toBe('top')
  expect(nearestToolbarEdge(752, 460, screen)).toBe('right')
  expect(nearestToolbarEdge(6, 240, screen)).toBe('left')
  expect(nearestToolbarEdge(300, 565, screen)).toBe('bottom')
  expect(nearestToolbarEdge(300, 82, screen)).toBeNull()
})

it('drops once, cancels on blur and removes document-level drag handlers on unmount', async () => {
  const position = ref<'top' | 'left' | 'bottom' | 'right'>('top')
  const notify = vi.fn()
  const container = document.body.appendChild(document.createElement('div'))
  const app = testApp(() => {
    const dock = useToolbarDock(position, notify)
    return () => h('div', { onMousedown: dock.startDrag }, h('div', { class: 'toolbar-handle' }))
  })
  app.mount(container)
  const handle = container.querySelector('.toolbar-handle')!
  const drag = () => {
    handle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 2, clientY: 200 }))
  }
  drag()
  window.dispatchEvent(new Event('blur'))
  document.dispatchEvent(new MouseEvent('mouseup'))
  expect(position.value).toBe('top')
  notify.mockClear()
  drag()
  document.dispatchEvent(new MouseEvent('mouseup'))
  await nextTick()
  expect(position.value).toBe('left')
  expect(notify).toHaveBeenCalledTimes(1)
  drag()
  app.unmount()
  document.dispatchEvent(new MouseEvent('mousemove', { clientX: 250, clientY: 2 }))
  document.dispatchEvent(new MouseEvent('mouseup'))
  window.dispatchEvent(new Event('resize'))
  expect(notify).toHaveBeenCalledTimes(1)
})

it('prepares late fields, respects keyboard navigation and cancels pending focus work', async () => {
  vi.useFakeTimers()
  const visible = ref(false)
  const container = document.body.appendChild(document.createElement('div'))
  const app = testApp(() => {
    useDataInputFocus(visible)
    return () => h('div', { class: 'data-input-dialog' }, h('input'))
  })
  app.mount(container)
  visible.value = true
  await nextTick()
  const input = container.querySelector('input')!
  expect(input.spellcheck).toBe(false)
  const next = input.parentElement!.appendChild(document.createElement('textarea'))
  await Promise.resolve()
  expect(next.spellcheck).toBe(false)
  input.click()
  vi.advanceTimersByTime(80)
  expect(document.activeElement).toBe(input)
  next.focus()
  vi.advanceTimersByTime(200)
  expect(document.activeElement).toBe(next)
  next.blur()
  input.click()
  visible.value = false
  await nextTick()
  vi.advanceTimersByTime(350)
  expect(document.activeElement).not.toBe(input)
  visible.value = true
  await nextTick()
  input.click()
  app.unmount()
  expect(vi.getTimerCount()).toBe(0)
})
