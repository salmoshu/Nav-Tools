import { afterEach, expect, it, vi } from 'vitest'
import { useConsole } from '@/composables/flow/useConsole'
import { useFlow } from '@/composables/flow/useFlow'

const flow = useFlow()
afterEach(() => {
  flow.clearRawData()
  vi.useRealTimers()
})

it.each([
  ['json', '{"x":1}\n{"x":2}\n'],
  ['csv', 'x,y\r\n1,3\r\n2,42\r\n'],
] as const)('parses %s once at every cut', (parser, text) => {
  for (let i = 0; i <= text.length; i++) {
    flow.clearRawData()
    flow.addRawData(text.slice(0, i), parser)
    flow.addRawData(text.slice(i), parser)
    flow.finishRawData()
    expect(flow.flowData.value.x).toEqual([1, 2])
    if (parser === 'csv') expect(flow.flowData.value.y).toEqual([3, 42])
  }
})
it('flushes only at a real end, resynchronizes after a long frame, and keeps full file history', () => {
  flow.addRawData('x'.repeat(100000))
  flow.addRawData('{"x":99}\n{"x":1}')
  expect(flow.flowData.value.x).toBeUndefined()
  expect(flow.droppedLines.value).toBe(1)
  flow.finishRawData()
  expect(flow.flowData.value.x).toEqual([1])
  const text =
    Array.from({ length: 5000 }, (_, x) => JSON.stringify({ time: x, x })).join('\n') + '\n'
  flow.addRawData(text)
  expect(flow.flowData.value.x).toHaveLength(100)
  expect(flow.flowData.value.timestamp).toHaveLength(100)
  expect(flow.flowData.value.x).toEqual(Array.from({ length: 100 }, (_, i) => 4900 + i))
  flow.initRawData(text)
  expect(flow.flowData.value.x).toHaveLength(5000)
})
it('flushes continuous HEX before the source stops, retaining every byte', () => {
  vi.useFakeTimers()
  const c = useConsole(false)
  c.displayFormat.value = 'hex'
  const packet = 'FF'.repeat(64)
  for (let i = 0; i < 1000; i++) {
    c.addMessage(packet)
    vi.advanceTimersByTime(10)
    if (i === 30) expect(c.messages.value.length).toBeGreaterThan(0)
  }
  expect(c.messages.value.at(-1)?.raw.length).toBeLessThanOrEqual(4096)
  c.finishMessages()
  expect(c.messages.value.map((m) => m.raw).join('')).toEqual(packet.repeat(1000))
  c.clearMessages()
})
it('recovers after an overlong line without interpreting its suffix as a new JSON message', () => {
  const c = useConsole(false)
  c.dataFormat.value = 'json'
  c.addMessage('a'.repeat(66000) + '{"x":99}\n{"x":1}')
  c.finishMessages()
  expect(c.skippedLines.value).toBe(1)
  expect(c.messages.value.map((m) => m.raw)).toEqual(['{"x":1}'])
  c.clearMessages()
})
