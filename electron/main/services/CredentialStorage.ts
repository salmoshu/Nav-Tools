export interface CredentialBackend {
  isEncryptionAvailable(): boolean
  getSelectedStorageBackend?(): string
}

/** Reject the Linux plaintext fallback and unknown backends. */
export function canProtectPassword(storage: CredentialBackend, platform = process.platform) {
  try {
    if (!storage.isEncryptionAvailable()) return false
    if (platform !== 'linux') return true
    return ['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'].includes(
      storage.getSelectedStorageBackend?.() ?? '',
    )
  } catch {
    return false
  }
}
