// Only channels used by the renderer belong here. Purpose-specific methods live in electronAPI.
export const invokeChannels = [
  'camera-calibration-access',
  'camera-calibration-close',
  'camera-calibration-observe',
  'camera-calibration-reconnect',
  'camera-calibration-snapshot',
  'camera-stream-sessions',
  'card-window-close-request-pending',
  'card-window-close-response',
  'clipboard-read-text',
  'clipboard-write-text',
  'close-network-connection',
  'close-serial-port',
  'create-desktop-shortcut',
  'data-injection-clear-target',
  'data-injection-mountpoints',
  'data-injection-start',
  'data-injection-status',
  'data-injection-stop',
  'file-playback-checkpoints',
  'file-playback-start',
  'file-playback-stop',
  'iap-upgrade-cancel',
  'iap-upgrade-snapshot',
  'iap-upgrade-start',
  'log-recording-start',
  'log-recording-stop',
  'network-connect-cancel',
  'open-application-window',
  'open-card-window',
  'open-file-dialog',
  'open-network-connection',
  'open-serial-port',
  'read-file-utf8',
  'search-serial-ports',
  'serial-connect-cancel',
  'send-data-chunk',
  'set-component-window-icon',
  'terminal-capabilities',
  'terminal-credential-status',
  'terminal-credential-remove',
  'terminal-credential-save',
  'terminal-file-tree-drag-temp-path',
  'terminal-host-key-response',
  'terminal-open-external',
  'terminal-path-read',
  'terminal-path-stat',
  'terminal-private-key-select',
  'terminal-session-attach',
  'terminal-session-clone',
  'terminal-session-close',
  'terminal-session-close-all',
  'terminal-session-create',
  'terminal-session-create-cancel',
  'terminal-session-delete',
  'terminal-session-download',
  'terminal-session-list',
  'terminal-session-list-dir',
  'terminal-session-rename',
  'terminal-session-resize',
  'terminal-session-run-command',
  'terminal-session-write',
  'terminal-sftp-choose-download',
  'terminal-sftp-choose-download-dir',
  'terminal-sftp-choose-upload',
  'terminal-sftp-download',
  'terminal-sftp-list',
  'terminal-sftp-mkdir',
  'terminal-sftp-remove',
  'terminal-sftp-rename',
  'terminal-sftp-upload',
  'terminal-ssh-config-list',
  'text-file-stream-close',
  'text-file-stream-open',
  'text-file-stream-read',
] as const
export type InvokeChannel = (typeof invokeChannels)[number]
export const onChannels = [
  'camera-calibration-state',
  'camera-calibration-switch-write',
  'camera-script-event',
  'camera-stream-status',
  'card-window-close-request',
  'data-injection-status',
  'file-playback-data',
  'file-playback-status',
  'iap-upgrade-event',
  'incoming-data',
  'log-recording-status',
  'main-process-message',
  'network-data-to-renderer',
  'network-disconnected',
  'open-application-selector',
  'restore-detached-panel',
  'rtknavi-log',
  'rtknavi-solution',
  'rtknavi-status',
  'rtkpost-finished',
  'rtkpost-log',
  'rtkpost-progress',
  'save-app-mode',
  'serial-data-to-renderer',
  'serial-disconnected',
  'source-data-bytes',
  'terminal-cwd',
  'terminal-host-key-mismatch',
  'terminal-host-key-prompt',
  'terminal-output',
  'terminal-sftp-transfer',
  'terminal-status',
  'update-status-changed',
  'window-state-changed',
] as const
export type OnChannel = (typeof onChannels)[number]
export const sendChannels = [
  'broadcast-incoming-data',
  'console-to-node',
  'map-tile-track-update',
  'serial-data-format',
  'terminal-file-tree-drag-overlay',
  'terminal-file-tree-start-drag',
] as const
export type SendChannel = (typeof sendChannels)[number]

export type BridgeListener = (event: undefined, ...args: any[]) => void

export interface NativeBridge {
  on(channel: OnChannel, listener: BridgeListener): () => void
  send(channel: SendChannel, ...args: unknown[]): void
  invoke(channel: InvokeChannel, ...args: unknown[]): Promise<any>
}

export interface RendererBridge extends NativeBridge {
  off(channel: OnChannel, listener: BridgeListener): void
}

export function allowed<T extends string>(channels: readonly T[], channel: string): T {
  if (!(channels as readonly string[]).includes(channel))
    throw new Error('不支持的 IPC 通道 ' + channel)
  return channel as T
}
