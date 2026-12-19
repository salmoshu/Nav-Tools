import { createHash } from 'node:crypto'
import { createReadStream, readFileSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parse } from 'yaml'

const packageInfo = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

export function validateTag(tag, version = packageInfo.version) {
  if (!/^\d+\.\d+\.\d+(?:-[\da-zA-Z.-]+)?$/.test(version) || tag !== 'v' + version) {
    throw new Error('发布标签必须为 v' + version + '，当前为 ' + String(tag))
  }
  return tag
}

function requireArtifact(file) {
  const info = statSync(file)
  if (!info.isFile() || !info.size) throw new Error('缺少有效构建产物 ' + file)
  return info.size
}

/** Only verify fixed output paths. Do not use a manifest-supplied URL as a local path. */
export async function verifyPackage(platform, directory, version = packageInfo.version) {
  if (platform === 'linux') {
    const archive = join(directory, 'Nav-Tools-Linux-' + version + '.tar.gz')
    requireArtifact(archive)
    return [archive]
  }
  if (platform === 'darwin') {
    const disk = join(directory, 'Nav-Tools-Mac-' + version + '-Installer.dmg')
    requireArtifact(disk)
    return [disk]
  }
  if (platform !== 'win32') throw new Error('不支持的安装包平台 ' + platform)
  const name = 'Nav-Tools-Windows-' + version + '-Setup.exe'
  const manifest = join(directory, 'latest.yml')
  const installer = join(directory, name)
  const blockmap = installer + '.blockmap'
  const size = requireArtifact(installer)
  requireArtifact(blockmap)
  const info = parse(readFileSync(manifest, 'utf8'))
  const entry = info?.files?.[0]
  if (
    info?.version !== version ||
    info.path !== name ||
    info.files?.length !== 1 ||
    entry?.url !== name ||
    entry.size !== size
  ) {
    throw new Error('更新清单与安装包版本、文件名或长度不匹配')
  }
  const hash = createHash('sha512')
  for await (const part of createReadStream(installer)) hash.update(part)
  const expected = hash.digest('base64')
  if (entry.sha512 !== expected || info.sha512 !== expected)
    throw new Error('安装包 SHA-512 校验失败')
  return [installer, blockmap, manifest]
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const command = process.argv[2]
  if (command === 'tag') {
    const tag =
      process.argv[3] ??
      process.env.GITHUB_REF_NAME ??
      execFileSync('git', ['describe', '--tags', '--exact-match', 'HEAD'], {
        encoding: 'utf8',
      }).trim()
    console.log(validateTag(tag))
  } else if (command === 'publish') {
    const tag = validateTag(
      execFileSync('git', ['describe', '--tags', '--exact-match', 'HEAD'], {
        encoding: 'utf8',
      }).trim(),
    )
    const files = await verifyPackage(process.platform, join('release', packageInfo.version))
    execFileSync(
      'gh',
      [
        'release',
        'create',
        tag,
        '--verify-tag',
        '--title',
        tag,
        '--notes-file',
        'release-notes.md',
        ...files,
      ],
      { stdio: 'inherit' },
    )
  } else if (command === 'check') {
    for (const name of await verifyPackage(process.platform, join('release', packageInfo.version)))
      console.log(name)
  } else throw new Error('请选择 tag 或 check')
}
