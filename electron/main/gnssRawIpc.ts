import { ipcMain } from 'electron'
import { BinaryFileReader, binaryFileInfo, localFile } from './services/BinaryFileReader'

export function registerGnssRawIpc(): void {
  const reader = new BinaryFileReader()
  ipcMain.handle('binary-file-info', (_event, file) => binaryFileInfo(file))
  ipcMain.handle('binary-file-read', (_event, file, offset, length, lastModified) =>
    reader.read(file, offset, length, lastModified),
  )
  ipcMain.handle('gnss-spp-file-info', async (_event, rawPath: unknown) => {
    const filePath = localFile(rawPath)
    const info = await binaryFileInfo(filePath)
    const tag = await reader.read(filePath + '.tag', 0, 76).catch(() => undefined)
    return { ...info, tag }
  })
  ipcMain.handle('gnss-spp-file-read', (_event, file, offset, length) =>
    reader.read(file, offset, length),
  )
  ipcMain.handle('data-format-read-head', (_event, file) => reader.read(file, 0, 64 * 1024))
}
