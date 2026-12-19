import type { SshConnectionProfile } from './TerminalTypes'

export function sshCredentialScope(profile: SshConnectionProfile): string {
  return JSON.stringify([
    profile.id,
    profile.host,
    profile.port,
    profile.username,
    profile.authMethod,
    profile.authMethod === 'private-key' ? profile.privateKeyPath : '',
    profile.proxyJump ?? '',
  ])
}
