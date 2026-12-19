import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createSshProfile } from '@/core/terminal/TerminalProfileStorage'
import { TerminalCredentialService } from '../../electron/main/services/TerminalCredentialService'

const temporaryDirectories: string[] = []
const endpoint = (id: string) => ({
  ...createSshProfile(),
  id,
  host: '192.0.2.10',
  username: 'user',
  port: 22,
  authMethod: 'password' as const,
})
const encryption = {
  getSelectedStorageBackend: () => 'gnome_libsecret',
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => Buffer.from(`protected:${value}`, 'utf8'),
  decryptString: (value: Buffer) => value.toString('utf8').replace(/^protected:/, ''),
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((dir) => fs.rm(dir, { recursive: true })))
})

describe('TerminalCredentialService', () => {
  it('persists secrets only as encrypted bytes and restores them by profile', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nav-tools-credentials-'))
    temporaryDirectories.push(directory)
    const service = new TerminalCredentialService(directory, encryption)

    await service.save(endpoint('robot-camera'), { password: 'test-secret' })

    const raw = await fs.readFile(path.join(directory, 'terminal-credentials.json'), 'utf8')
    expect(raw).not.toContain('test-secret')
    expect(await service.load(endpoint('robot-camera'))).toEqual({ password: 'test-secret' })
  })

  it('removes a remembered credential without affecting other profiles', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nav-tools-credentials-'))
    temporaryDirectories.push(directory)
    const service = new TerminalCredentialService(directory, encryption)
    await service.save(endpoint('one'), { password: 'first' })
    await service.save(endpoint('two'), { password: 'second' })

    await service.remove('one')

    expect(await service.load(endpoint('one'))).toBeUndefined()
    expect(await service.load(endpoint('two'))).toEqual({ password: 'second' })
  })
})

it('exposes only flags and refuses to reuse secrets on a different destination', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nav-tools-credentials-'))
  temporaryDirectories.push(dir)
  const service = new TerminalCredentialService(dir, encryption)
  const profile = endpoint('test')
  await service.save(profile, { password: 'saved', jumpSecret: 'one-use-only' })
  expect(await service.status(profile)).toEqual({
    canSave: true,
    hasPassword: true,
    hasPassphrase: false,
  })
  expect(await service.load(profile)).toEqual({ password: 'saved' })
  for (const change of [
    { port: 2022 },
    { host: '192.0.2.11' },
    { username: 'other' },
    { proxyJump: 'jump-host' },
    { authMethod: 'agent' as const },
  ]) {
    expect(await service.load({ ...profile, ...change })).toBeUndefined()
  }
  const insecure = new TerminalCredentialService(
    dir,
    { ...encryption, getSelectedStorageBackend: () => 'basic_text' },
    'linux',
  )
  expect(await insecure.status(profile)).toEqual({
    canSave: false,
    hasPassword: false,
    hasPassphrase: false,
  })
  await expect(insecure.save(profile, { password: 'ignored' })).rejects.toThrow(/unavailable/)
  expect(await service.load(profile)).toEqual({ password: 'saved' })
})

it('serializes concurrent saves to independent profiles', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nav-tools-credentials-'))
  temporaryDirectories.push(dir)
  const service = new TerminalCredentialService(dir, encryption)
  const profiles = ['a', 'b', 'c'].map(endpoint)
  await Promise.all(profiles.map((p) => service.save(p, { password: p.id })))
  for (const profile of profiles)
    expect(await service.load(profile)).toEqual({ password: profile.id })
})
