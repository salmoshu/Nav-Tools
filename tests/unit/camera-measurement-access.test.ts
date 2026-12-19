import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  CameraMeasurementAccessStore,
  canProtectPassword,
} from '../../electron/main/services/CameraMeasurementAccessStore'

const mock = vi.hoisted(() => ({ file: '', available: true, sealed: new Map<string, string>() }))
vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => mock.available,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: (text: string) => {
      const id = 'fake-key-' + mock.sealed.size
      mock.sealed.set(id, text)
      return Buffer.from(id)
    },
    decryptString: (buffer: Buffer) => mock.sealed.get(buffer.toString()) ?? '',
  },
}))
vi.mock('node:fs', () => ({
  default: {
    mkdirSync: vi.fn(),
    readFileSync: () => mock.file,
    writeFileSync: (_path: string, text: string) => {
      mock.file = text
    },
  },
}))
const store = new CameraMeasurementAccessStore('/mock')
const access = { host: 'camera-one', port: 22, username: 'demo', password: 'mock-only' }
const request = { ...access, password: '' }
beforeEach(() => {
  mock.file = ''
  mock.available = true
  mock.sealed.clear()
})
describe('measurement secrets', () => {
  it('offers only metadata to the renderer and requires an exact identity match', () => {
    expect(store.save(access)).toBe(true)
    expect(mock.file).not.toContain(access.password)
    expect(store.load()).toMatchObject({ hasPassword: true })
    expect(store.load()).not.toHaveProperty('password')
    expect(store.resolve(request)).toEqual(access)
    for (const changes of [{ host: 'camera-two' }, { port: 2222 }, { username: 'guest' }])
      expect(() => store.resolve({ ...request, ...changes })).toThrow(/SSH/)
    mock.file = JSON.stringify({ ...JSON.parse(mock.file), host: 'camera-two' })
    expect(() => store.resolve({ ...request, host: 'camera-two' })).toThrow()
    expect(store.load().hasPassword).toBe(false)
  })
  it('requires re-entry when the endpoint was not inside the protected value', () => {
    mock.sealed.set('legacy', 'old-value')
    mock.file = JSON.stringify({
      ...request,
      passwordEncrypted: Buffer.from('legacy').toString('base64'),
    })
    expect(store.load().hasPassword).toBe(false)
    expect(() => store.resolve(request)).toThrow(/SSH/)
    store.save(access)
    mock.sealed.clear()
    expect(store.load().hasPassword).toBe(false)
  })

  it('does not reuse or create unprotected storage, even if keychain access changes', () => {
    mock.file = JSON.stringify({
      ...request,
      passwordPlaintext: Buffer.from(access.password).toString('base64'),
    })
    expect(() => store.resolve(request)).toThrow()
    mock.available = false
    expect(store.resolve(access)).toEqual(access)
    expect(store.save(access)).toBe(false)
    expect(Object.keys(JSON.parse(mock.file)).sort()).toEqual([
      'host',
      'port',
      'username',
      'version',
    ])
    expect(store.load().hasPassword).toBe(false)
    mock.available = true
    expect(() => store.resolve(request)).toThrow()
  })
  it('rejects unprotected Linux backends', () => {
    for (const name of ['basic_text', 'unknown'] as const)
      expect(
        canProtectPassword(
          { isEncryptionAvailable: () => true, getSelectedStorageBackend: () => name },
          'linux',
        ),
      ).toBe(false)
  })
})
