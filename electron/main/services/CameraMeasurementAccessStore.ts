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
    const { host, port, username, passwordEncrypted } = this.read()
    return {
      host,
      port,
      username,
      hasPassword: Boolean(passwordEncrypted && canProtectPassword(safeStorage)),
      canSavePassword: canProtectPassword(safeStorage),
    }
  }

  resolve(access: CameraMeasurementAccess): CameraMeasurementAccess {
    if (access.password) return access
    const stored = this.read()
    if (matches(stored, access) && stored.passwordEncrypted && canProtectPassword(safeStorage)) {
      try {
        const decrypted = safeStorage.decryptString(Buffer.from(stored.passwordEncrypted, 'base64'))
        if (stored.version === undefined && decrypted) return { ...access, password: decrypted }
        const bound = JSON.parse(decrypted)
        if (
          stored.version === 2 &&
          matches(bound, access) &&
          typeof bound.password === 'string' &&
          bound.password
        )
          return { ...access, password: bound.password }
      } catch {
        /* A keychain change requires fresh input. */
      }
    }
    throw new Error('请为当前主机、端口和用户名重新输入 SSH 密码')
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
