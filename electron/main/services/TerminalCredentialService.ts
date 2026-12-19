import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { canProtectPassword, type CredentialBackend } from './CredentialStorage'
import type {
  SshConnectionProfile,
  SshConnectionSecrets,
} from '../../../src/core/terminal/TerminalTypes'
import { sshCredentialScope } from '../../../src/core/terminal/SshCredentialScope'

interface EncryptionAdapter extends CredentialBackend {
  encryptString(value: string): Buffer
  decryptString(value: Buffer): string
}
interface CredentialFile {
  version: 1
  credentials: Record<string, string>
}

/** Bind each remembered secret to the destination and authentication method inside safeStorage. */
export class TerminalCredentialService {
  private readonly file: string
  private pending = Promise.resolve()
  constructor(
    private readonly userDataPath: string,
    private readonly encryption: EncryptionAdapter,
    private readonly platform = process.platform,
  ) {
    this.file = path.join(userDataPath, 'terminal-credentials.json')
  }

  async status(profile?: SshConnectionProfile) {
    const canSave = canProtectPassword(this.encryption, this.platform)
    const stored = profile && canSave ? await this.load(profile) : undefined
    return { canSave, hasPassword: !!stored?.password, hasPassphrase: !!stored?.passphrase }
  }

  async load(profile: SshConnectionProfile): Promise<SshConnectionSecrets | undefined> {
    if (!profile.id || !canProtectPassword(this.encryption, this.platform)) return
    await this.pending
    const entries = (await this.read()).credentials
    if (!Object.hasOwn(entries, profile.id)) return
    try {
      const decoded = JSON.parse(
        this.encryption.decryptString(Buffer.from(entries[profile.id], 'base64')),
      )
      // Legacy credentials have no authenticated destination. Require new input once.
      if (decoded?.scope !== sshCredentialScope(profile)) return
      return matchingSecrets(profile, decoded)
    } catch {
      return
    }
  }

  async save(profile: SshConnectionProfile, secrets: SshConnectionSecrets) {
    if (!profile?.id) throw new Error('SSH profile id is required')
    if (!canProtectPassword(this.encryption, this.platform))
      throw new Error('Secure credential storage is unavailable')
    const normalized = matchingSecrets(profile, secrets)
    if (!normalized) return
    const encrypted = this.encryption
      .encryptString(JSON.stringify({ scope: sshCredentialScope(profile), ...normalized }))
      .toString('base64')
    await this.update((entries) => {
      Object.defineProperty(entries, profile.id, {
        value: encrypted,
        enumerable: true,
        configurable: true,
        writable: true,
      })
      return true
    })
  }

  remove(profileId: string) {
    return this.update((entries) => {
      if (!Object.hasOwn(entries, profileId)) return false
      delete entries[profileId]
      return true
    })
  }

  private async read(): Promise<CredentialFile> {
    try {
      const parsed = JSON.parse(await fs.readFile(this.file, 'utf8'))
      if (
        parsed?.version !== 1 ||
        !parsed.credentials ||
        typeof parsed.credentials !== 'object' ||
        Array.isArray(parsed.credentials)
      )
        throw new Error('Invalid SSH credential storage')
      return parsed
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT')
        return { version: 1, credentials: {} }
      throw error
    }
  }

  private update(change: (entries: CredentialFile['credentials']) => boolean) {
    const task = this.pending.then(async () => {
      const file = await this.read()
      if (!change(file.credentials)) return
      await fs.mkdir(this.userDataPath, { recursive: true })
      const temp = this.file + '.' + randomUUID() + '.tmp'
      try {
        await fs.writeFile(temp, JSON.stringify(file, null, 2), {
          encoding: 'utf8',
          mode: 0o600,
          flag: 'wx',
        })
        await fs.rename(temp, this.file)
      } finally {
        await fs.unlink(temp).catch(() => undefined)
      }
    })
    this.pending = task.catch(() => undefined)
    return task
  }
}
function matchingSecrets(profile: SshConnectionProfile, value: SshConnectionSecrets) {
  if (profile.authMethod === 'password' && typeof value.password === 'string' && value.password)
    return { password: value.password }
  if (
    profile.authMethod === 'private-key' &&
    typeof value.passphrase === 'string' &&
    value.passphrase
  )
    return { passphrase: value.passphrase }
}
