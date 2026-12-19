import fs from 'node:fs'
import path from 'node:path'
import { safeStorage } from 'electron'
import { canProtectPassword } from './CredentialStorage'
export { canProtectPassword } from './CredentialStorage'
import type { CameraMeasurementAccess } from './CameraSshMeasurementChannel'

type Endpoint = Omit<CameraMeasurementAccess, 'password'>
interface StoredAccess extends Partial<Endpoint> {
  passwordEncrypted?: string
  version?: number
}

function matches(access: Partial<Endpoint>, requested: Endpoint) {
  return (
    access.host === requested.host &&
    access.port === requested.port &&
    access.username === requested.username
  )
}

/** Only the main process reads secrets. Previously unprotected passwords must be re-entered. */
export class CameraMeasurementAccessStore {
  private readonly file: string
  constructor(userDataDir: string) {
    this.file = path.join(userDataDir, 'camera-measurement-ssh.json')
  }

  private read(): StoredAccess {
    try {
      const value = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      return value && typeof value === 'object' ? value : {}
    } catch {
      return {}
    }
  }

  load() {
    const stored = this.read()
    const { host, port, username } = stored
    const canSavePassword = canProtectPassword(safeStorage)
    return {
      host,
      port,
      username,
      hasPassword: canSavePassword && Boolean(this.password(stored)),
      canSavePassword,
    }
  }

  resolve(access: CameraMeasurementAccess): CameraMeasurementAccess {
    if (access.password) return access
    const stored = this.read()
    const password =
      matches(stored, access) && canProtectPassword(safeStorage) ? this.password(stored) : undefined
    if (password) return { ...access, password }
    throw new Error('请为当前主机、端口和用户名重新输入 SSH 密码')
  }

  private password(stored: StoredAccess): string | undefined {
    if (
      stored.version !== 2 ||
      !stored.passwordEncrypted ||
      !stored.host ||
      !stored.username ||
      !Number.isInteger(stored.port)
    )
      return
    try {
      const bound = JSON.parse(
        safeStorage.decryptString(Buffer.from(stored.passwordEncrypted, 'base64')),
      )
      if (matches(stored, bound) && typeof bound.password === 'string' && bound.password)
        return bound.password
    } catch {
      // Unreadable secrets and pre-binding formats require re-entry.
    }
  }

  save(access: CameraMeasurementAccess) {
    const { host, port, username, password } = access
    const stored: StoredAccess = { host, port, username, version: 2 }
    if (password && canProtectPassword(safeStorage)) {
      try {
        stored.passwordEncrypted = safeStorage
          .encryptString(JSON.stringify({ host, port, username, password }))
          .toString('base64')
      } catch {
        /* Persist the endpoint alone if the keychain became unavailable. */
      }
    }
    fs.mkdirSync(path.dirname(this.file), { recursive: true })
    fs.writeFileSync(this.file, JSON.stringify(stored, null, 2), { encoding: 'utf8', mode: 0o600 })
    return Boolean(stored.passwordEncrypted)
  }
}
