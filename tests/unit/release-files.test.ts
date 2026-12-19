// @vitest-environment node
import { createHash } from 'node:crypto'
import { mkdir, copyFile, mkdtemp, symlink, writeFile, readFile, rm } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import { it, expect } from 'vitest'
import { verifyPackage, validateTag } from '../../scripts/release-files.mjs'

it('requires exact release tags', () => {
  expect(validateTag('v1.2.3', '1.2.3')).toBe('v1.2.3')
  for (const invalid of ['1.2.3', 'v1.2.2', 'v1.2.3/x', undefined])
    expect(() => validateTag(invalid, '1.2.3')).toThrow()
})

it('checks the installer, blockmap and updater metadata before publishing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nav-release-'))
  try {
    const exe = 'Nav-Tools-Windows-1.2.3-Setup.exe'
    const sha512 = createHash('sha512').update('0123').digest('base64')
    const entry = { url: exe, size: 4, sha512 }
    const info = { version: '1.2.3', files: [entry], path: exe, sha512 }
    const check = () => verifyPackage('win32', dir, '1.2.3')
    const manifest = join(dir, 'latest.yml')
    await writeFile(manifest, stringify(info))
    await writeFile(join(dir, exe), '0123')
    await expect(check()).rejects.toThrow()
    await writeFile(join(dir, exe + '.blockmap'), 'blockmap')
    expect(await check()).toEqual([join(dir, exe), join(dir, exe + '.blockmap'), manifest])
    await writeFile(join(dir, exe), '3120')
    await expect(check()).rejects.toThrow(/SHA-512/)
    await writeFile(join(dir, exe), '0123')
    for (const invalid of [
      { version: '1.2.4' },
      { path: '../other.exe' },
      { files: [{ ...entry, size: 6 }] },
      { files: [] },
      { sha512: 'wrong' },
    ]) {
      await writeFile(manifest, stringify({ ...info, ...invalid }))
      await expect(check()).rejects.toThrow()
    }
    await expect(verifyPackage('linux', dir, '1.2.3')).rejects.toThrow()
    await writeFile(join(dir, 'Nav-Tools-Linux-1.2.3.tar.gz'), 'archive')
    expect(await verifyPackage('linux', dir, '1.2.3')).toHaveLength(1)
  } finally {
    await rm(dir, { recursive: true })
  }
})

it('preflights both output folders without following a link to dependencies or release files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nav-clean-'))
  try {
    const script = join(dir, 'scripts', 'clean-build.mjs')
    const clean = () => execFileSync(process.execPath, [script], { cwd: dir, stdio: 'pipe' })
    for (const sub of ['scripts', 'release', 'node_modules', 'dist']) {
      await mkdir(join(dir, sub))
      await writeFile(join(dir, sub, 'marker'), sub)
    }
    await copyFile('scripts/clean-build.mjs', script)
    const electron = join(dir, 'dist-electron')
    await symlink(join(dir, 'release'), electron, process.platform === 'win32' ? 'junction' : 'dir')
    expect(clean).toThrow(/拒绝清理/)
    expect(await readFile(join(dir, 'dist', 'marker'), 'utf8')).toBe('dist')
    await rm(electron)
    await mkdir(electron)
    clean()
    clean()
    for (const sub of ['release', 'node_modules']) {
      expect(await readFile(join(dir, sub, 'marker'), 'utf8')).toBe(sub)
    }
    for (const sub of ['dist', 'dist-electron']) {
      await expect(readFile(join(dir, sub))).rejects.toMatchObject({ code: 'ENOENT' })
    }
  } finally {
    await rm(dir, { recursive: true })
  }
})

it('runs checks before packaging, and only the upload job can publish', async () => {
  const workflow = async (name: string) =>
    parse(await readFile('.github/workflows/' + name + '.yml', 'utf8'))
  const ci = await workflow('ci'),
    build = await workflow('build'),
    release = await workflow('release')
  expect(ci.on).toHaveProperty('pull_request')
  expect(ci.on).not.toHaveProperty('pull_request_target')
  expect(ci.permissions.contents).toBe('read')
  expect(ci.jobs.verify.steps.map((s: { run?: string }) => s.run)).toEqual(
    expect.arrayContaining([
      'pnpm install --frozen-lockfile',
      'pnpm run verify',
      'pnpm run test:e2e:production',
      'pnpm run test:desktop:acquisition',
      'pnpm run test:desktop:gnss',
      'pnpm run test:desktop:injection',
    ]),
  )
  expect(build.jobs.checks.uses).toBe('./.github/workflows/ci.yml')
  expect(build.jobs.package.needs).toBe('checks')
  expect(build.jobs.package.steps.map((s: { run?: string }) => s.run)).toContain(
    'node scripts/release-files.mjs tag',
  )
  expect(release.jobs.build.uses).toBe('./.github/workflows/build.yml')
  expect(release.jobs.publish.needs).toBe('build')
  expect(release.permissions.contents).toBe('read')
  expect(release.jobs.publish.permissions.contents).toBe('write')
  const commands = JSON.stringify(release.jobs.publish.steps)
  expect(commands).toContain('actions/download-artifact@')
  expect(commands).not.toContain('electron-builder')
  const { scripts } = JSON.parse(await readFile('package.json', 'utf8'))
  expect(scripts.rebuild).toBe('pnpm install --frozen-lockfile && pnpm run build:dir')
  expect(scripts.build).toContain('electron-builder --publish never')
  expect(scripts.verify).toContain('pnpm run test:smoke')
})
