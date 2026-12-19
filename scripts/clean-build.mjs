import { lstat, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

// Check both destinations before clearing either build. Reject symlinks and junctions.
const directories = []
for (const name of ['dist', 'dist-electron']) {
  const target = fileURLToPath(new URL('../' + name, import.meta.url))
  const info = await lstat(target).catch((error) => {
    if (error.code !== 'ENOENT') throw error
  })
  if (!info) continue
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('拒绝清理非构建目录 ' + target)
  directories.push(target)
}
for (const directory of directories) await rm(directory, { recursive: true })
