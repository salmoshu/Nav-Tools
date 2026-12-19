import { BrowserWindow, ipcMain } from 'electron'
import { showScopedSaveDialog } from './dialogs'
import { MixedFileExport, type MixedExportRequest } from './services/MixedFileExport'
import { BinaryFileReader, binaryFileInfo, localFile } from './services/BinaryFileReader'

export function registerGnssRawIpc(): MixedFileExport {
  const reader = new BinaryFileReader()
  const exporter = new MixedFileExport(reader)
  ipcMain.on('mixed-export-cancel', (event) => exporter.cancel(event.sender.id))
  ipcMain.handle('mixed-export-save', async (event, request: MixedExportRequest) => {
    const owner = event.sender
    const id = owner.id
    const cancel = () => exporter.cancel(id)
    const navigation = ({
      isMainFrame,
      isSameDocument,
    }: {
      isMainFrame: boolean
      isSameDocument: boolean
    }) => {
      if (isMainFrame && !isSameDocument) cancel()
    }
    owner.once('destroyed', cancel)
    owner.once('render-process-gone', cancel)
    owner.on('did-start-navigation', navigation)
    try {
      return await exporter.save(id, request, async (suggestion) => {
        if (owner.isDestroyed()) return
        const result = await showScopedSaveDialog(
          BrowserWindow.fromWebContents(owner),
          'mixed-export',
          {
            defaultPath: suggestion,
            filters: [{ name: request.kind.toUpperCase(), extensions: [request.kind] }],
          },
        )
        return result.canceled ? undefined : result.filePath
      })
    } finally {
      owner.removeListener('destroyed', cancel)
      owner.removeListener('render-process-gone', cancel)
      owner.removeListener('did-start-navigation', navigation)
    }
  })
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
  return exporter
}
