import { describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { notificationText } from '@/core/platform/NotificationText'
import { ElMessage } from '@/components/appMessage'
import { ElMessage as original } from 'element-plus'

vi.mock('element-plus', () => ({
  ElMessage: Object.assign(vi.fn(), { error: vi.fn(), warning: vi.fn() }),
}))

describe('transient notifications', () => {
  it('removes Electron wrappers, generic failure headers, stacks and credentials', () => {
    expect(
      notificationText(
        "Failed Error invoking remote method 'camera-calibration-start': Error: 目标不符。",
      ),
    ).toBe('目标不符。')
    expect(
      notificationText(
        "读取失败：Error invoking remote method 'read': Error: Error: 设备离线\n at read (app.js:4:8)",
      ),
    ).toBe('读取失败：设备离线')
    expect(
      notificationText('Failed\nTypeError: Bad RTSP URL rtsp://root:123@127.0.0.1:554/live'),
    ).toBe('Bad RTSP URL rtsp://127.0.0.1:554/live')
    expect(notificationText('Error:')).toBe('Error')
  })

  it('keeps a useful cause instead of command output or a dump', () => {
    expect(
      notificationText(
        'Command failed: tool --key abc\nbanner\nwrite failed: Permission denied\n   at run (file:3)',
      ),
    ).toBe('write failed: Permission denied')
    expect(notificationText('连接失败：\n对方拒绝连接\n调试信息')).toBe('连接失败： 对方拒绝连接')
    expect(
      notificationText('串口上报 1 个目标，与配置的 2 个不符。' + '后续调试信息'.repeat(100)),
    ).toBe('串口上报 1 个目标，与配置的 2 个不符。')
    expect(notificationText('COM17 (SetCommState): Unknown error code 31')).toBe(
      'COM17 (SetCommState): Unknown error code 31',
    )
  })

  it('bounds unbroken tokens without losing the filename or splitting surrogate pairs', () => {
    const text = notificationText('打开失败 ' + '📂'.repeat(1000) + '/测量.csv')
    expect(text).toMatch(/^打开失败 📂+…📂+\/测量\.csv$/u)
    expect(Array.from(text).length).toBeLessThan(60)
  })

  it('formats text and options without mutating caller data or changing rich messages', () => {
    const options = { message: 'Error: unavailable', duration: 0, onClose: vi.fn() }
    ElMessage.error(options)
    expect(original.error).toHaveBeenCalledWith({ ...options, message: 'unavailable' })
    expect(options.message).toBe('Error: unavailable')
    ElMessage('Error: disconnected')
    expect(original).toHaveBeenCalledWith('disconnected', undefined)
    const detail = h('details', 'Fingerprint')
    ElMessage.warning({ message: detail, duration: 0 })
    expect(original.warning).toHaveBeenCalledWith({ message: detail, duration: 0 })
  })
})
