import { it, expect } from 'vitest'
import {
  acceptsDetachedMessage,
  detachedMessage,
} from '../../electron/main/services/DetachedPanelData'

it('separates source windows and sends binary message lists only to matching message panels', () => {
  const panels = [1, 2].flatMap((originWebContentsId) =>
    ['raw-messages', 'gnss-deviation'].map((windowId) => ({ originWebContentsId, windowId })),
  )
  const targets = (sender: number, route: unknown) => {
    const message = detachedMessage('', undefined, route)!
    expect(message.args[2]).toBe(route)
    return panels.filter((panel) => acceptsDetachedMessage(panel, sender, message.rawOnly))
  }
  const raw = { mixed: [{ kind: 'rtcm3', bytes: Uint8Array.of(211, 10, 36) }] }
  expect(targets(1, raw)).toEqual([panels[0]])
  expect(targets(2, [])).toEqual([panels[2]])
  expect(targets(2, 'mixed')).toEqual([panels[2], panels[3]])
  expect(targets(1, 'spp')).toEqual(panels.slice(0, 2))
  expect(targets(1, undefined)).toEqual(panels.slice(0, 2))
  expect(targets(3, 'mixed')).toEqual([])
  expect(detachedMessage('', undefined, { mixed: [{ bytes: 'bad' }] })).toBeUndefined()
  expect(detachedMessage([], undefined, 'mixed')).toBeUndefined()
})
