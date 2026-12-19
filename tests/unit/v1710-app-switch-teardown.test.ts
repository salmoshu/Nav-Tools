import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const deviceSource = readFileSync('src/hooks/useDevice.ts', 'utf8')
const dashboardSource = readFileSync('src/components/Dashboard.vue', 'utf8')

function functionBody(source: string, startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker)
  const end = source.indexOf(endMarker, start)
  if (start === -1 || end === -1) throw new Error(`marker not found: ${startMarker} / ${endMarker}`)
  return source.slice(start, end)
}

describe('v1.7.10 app-switch connection teardown regressions', () => {
  it('removes the current device when switching applications', () => {
    // 应用切换 → 移除当前设备（连接断开 + 循环重连停止）
    const watcher = dashboardSource.match(
      /watch\(\s*currentApplicationId,\s*\(next,\s*previous\)\s*=>\s*\{([\s\S]*?)\},\s*\{\s*flush:\s*'sync'/,
    )
    expect(watcher).not.toBeNull()
    expect(watcher![1]).toContain('!shouldPreserveDeviceForHandoff(previous, next)')
    expect(watcher![1]).toContain('device.removeCurrDevice({ clearWorkspace: true })')
    const removeBody = functionBody(deviceSource, 'const removeCurrDevice', 'const closeCurrDevice')
    expect(removeBody).toContain('const closing = closeCurrDevice()')
    expect(removeBody).toContain('globalDevice.value = { connected: null }')
    expect(removeBody).toContain('clearGnssData()')
    expect(removeBody).toContain('clearFlowConsole()')
  })

  it('cancels the reconnect timer before closing the NETWORK connection', () => {
    const body = functionBody(deviceSource, 'const closeCurrDevice', 'const loadSingleFileHandoff')
    expect(body).toContain('cancelNetworkReconnect()')
    expect(body.indexOf('cancelNetworkReconnect()')).toBeLessThan(
      body.indexOf('networkService.close()'),
    )
  })

  it('invalidates in-flight NETWORK attempts on remove/close so a late open() cannot resurrect connected', () => {
    // 循环重连的在途 open() 在 removeCurrDevice/closeCurrDevice 之后才成功时,
    // 若不作废尝试序号, 会把 connected 重新置为 true(socket 实际已被销毁) —— 假「已连接」
    const body = functionBody(deviceSource, 'const closeCurrDevice', 'const loadSingleFileHandoff')
    expect(body).toContain('networkOpenAttempt++')
    expect(body.indexOf('networkOpenAttempt++')).toBeLessThan(
      body.indexOf('networkService.close()'),
    )
  })

  it('keeps the late-callback attempt guard in openNetworkDevice', () => {
    const openBody = functionBody(
      deviceSource,
      'function openNetworkDevice',
      'function routeIncomingData',
    )
    expect(openBody).toContain('const attempt = ++networkOpenAttempt')
    expect(
      openBody.match(/if \(attempt !== networkOpenAttempt(?: \|\| [^)]+)?\) return/g)?.length,
    ).toBe(2)
  })
})
