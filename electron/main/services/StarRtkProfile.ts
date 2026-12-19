import { randomUUID } from 'node:crypto'
import { open, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import {
  rebaseStarRtkOgConfig,
  type StarRtkOgScope,
} from '../../../src/core/gnsslib/StarRtkOgConfig'

export async function prepareStarRtkProfile(
  sourcePath: string | undefined,
  content: string,
  fallbackPath: string,
  scope: StarRtkOgScope,
): Promise<{ path: string; cleanup: () => Promise<void> }> {
  let target = fallbackPath
  if (sourcePath) {
    const source = path.resolve(sourcePath)
    const original = await readFile(source, 'utf8').catch((error: { code?: string }) => {
      if (error.code === 'ENOENT') return undefined
      throw error
    })
    if (original?.replace(/^\uFEFF/, '') === content.replace(/^\uFEFF/, '')) {
      return { path: source, cleanup: async () => {} }
    }
    // OG resolves paths relative to -k, including options unknown to this app.
    target = path.join(path.dirname(source), `.starrtk-${randomUUID()}.yaml`)
  } else {
    content = rebaseStarRtkOgConfig(content, scope, (value) => path.resolve(process.cwd(), value))
  }

  const handle = await open(target, 'wx', 0o600).catch((error: { code?: string }) => {
    if (
      sourcePath &&
      ['EACCES', 'EPERM', 'EROFS', 'ENOENT', 'ENOTDIR'].includes(error.code ?? '')
    ) {
      throw new Error('无法在原配置目录创建临时文件，请将配置另存到可写目录后重试。', {
        cause: error,
      })
    }
    throw error
  })
  const cleanup = () => rm(target, { force: true })
  try {
    try {
      await handle.writeFile(content, 'utf8')
    } finally {
      await handle.close()
    }
  } catch (error) {
    await cleanup().catch(() => undefined)
    throw error
  }
  return { path: target, cleanup }
}
