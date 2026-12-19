// Binary contents are read by the shared range reader.
import { ipcMain } from 'electron'
import * as fsPromises from 'node:fs/promises'
import * as path from 'node:path'
import { collectPartFamily, MCAP_PART_PATTERN } from '../../src/core/lidar/McapPartFamily'

export function registerLidarIpc(): void {
  // 给定一个分片路径(part_N.mcap)，列出同目录整族分片的绝对路径(分片号升序)；
  // 非分片名/目录不可读时返回空数组，渲染侧按单文件回落。
  ipcMain.handle('lidar-mcap-list-family', async (_event, rawPath: unknown) => {
    if (typeof rawPath !== 'string' || !rawPath.trim()) return []
    const filePath = path.resolve(rawPath)
    if (!MCAP_PART_PATTERN.test(path.basename(filePath))) return []
    try {
      const dir = path.dirname(filePath)
      const entries = await fsPromises.readdir(dir)
      return collectPartFamily(entries, path.basename(filePath)).map((name) =>
        path.join(dir, name),
      )
    } catch {
      return []
    }
  })
}
