import { createHash } from 'node:crypto'
import path from 'node:path'
import type { IPty } from 'node-pty'
import type { Client, ClientChannel, ConnectConfig, HostVerifier, SFTPWrapper } from 'ssh2'
import {
  sshConnectionKey,
  type HostKeyMismatchEvent,
  type HostKeyPromptEvent,
  type LocalShellKind,
  type PortForwardRule,
  type SftpEntry,
  type SftpTransferEvent,
  type SshConnectionProfile,
  type SshConnectionSecrets,
  type TerminalCapabilities,
  type TerminalCreateRequest,
  type TerminalCwdEvent,
  type TerminalPathRead,
  type TerminalPathStat,
  type TerminalSessionDir,
  type TerminalSessionInfo,
  type TerminalStatusEvent,
} from '../../../src/core/terminal/TerminalTypes'
import { parseFindListing, sortDirectoryEntries } from '../../../src/core/terminal/DirectoryListing'
import { interpolateCommandTemplate } from '../../../src/core/terminal/CommandTemplate'
import {
  buildShellCommand,
  quoteShellArg,
  shellFamilyFor,
  type ShellFamily,
} from '../../../src/core/terminal/ShellQuote'
import { isTerminalPreviewSupported, mimeFromPath } from '../../../src/core/terminal/FileMime'
import type { TerminalPortForwarder, TerminalServiceHost } from './TerminalServiceHost'

const MAX_SCROLLBACK_CHARS = 1_000_000
const SSH_CONNECT_TIMEOUT_MS = 35_000
const SSH_CHANNEL_TIMEOUT_MS = 15_000
/** WSL 侧命令回传的字节上限(预览用,与 readSessionPath 的 maxBytes 对齐) */
const WSL_OUTPUT_MAX_BYTES = 8 * 1024 * 1024
/** 单次列目录的条目上限:`/` 或 `node_modules` 这类目录不设限会拖死面板 */
const MAX_DIR_ENTRIES = 2000
const HOST_KEY_RESPONSE_TIMEOUT_MS = 30_000
/** 让 bash 在每个提示符前上报 OSC 7 cwd;仅对 bash 注入,zsh/fish 跳过避免报错 */
const OSC7_PROMPT_COMMAND = 'printf "\\e]7;file://%s%s\\e\\\\" "$HOSTNAME" "$PWD"'
/**
 * bash 命令块标记(OSC 133):PROMPT_COMMAND 在每个提示符处上报上一条命令的
 * 退出码(D)与提示符起点(A);DEBUG trap 在用户命令执行前触发并上报 base64
 * 编码的命令文本(C)。定义在 PROMPT_COMMAND 内,随环境变量传入,不落盘、
 * 不修改用户的 shell 配置文件。
 *
 * 三条不变量(均被真实会话验证过):
 * 1. C 标记必须写到启动时用 exec {fd}>&1 保存的终端 fd——若写 stdout,
 *    用户命令的重定向(for ... done > f、echo x > f)会把标记吞进文件,
 *    终端反而收不到,GUI 出现「(未捕获命令)」且用户文件被控制字节污染。
 * 2. __nav133_emit 保证每条命令行只发一次 C:复合命令(for/while)会对
 *    循环体每条子命令反复触发 DEBUG,靠标志位去重;PROMPT_COMMAND 末尾
 *    重新置位,该赋值自身触发 trap 时 emit=0,被静默跳过。
 * 3. PROMPT_COMMAND 自身执行期间必须摘掉 DEBUG trap:空回车/Ctrl+C 不会
 *    消耗 trap,若不先解除,下面的 OSC7 printf 与 trap 语句会被当成
 *    「用户命令」上报,GUI 出现 printf 幻影块。注意 trap - DEBUG 必须是
 *    PROMPT_COMMAND 里的直接语句——包成函数调用不生效(bash 实测),它
 *    自身靠过滤器的 trap * 模式放行;__nav_e=$? 保持最先执行以拿到真实
 *    退出码。handler 内部不要再放 trap - DEBUG(同样因函数包裹而无效)。
 */
const OSC133_BASH_INTEGRATION = [
  '__nav_e=$?',
  'trap - DEBUG',
  'printf "\\e]133;D;%s\\a\\e]133;A\\a" "$__nav_e"',
  OSC7_PROMPT_COMMAND,
  // 首次提示符时保存终端 fd;此后所有 C 标记写这里,不受用户重定向影响。
  // 必须包成 { ...; } 2>/dev/null:直接写 exec {fd}>&1 2>/dev/null 会让 2>/dev/null
  // 成为 exec 自身的重定向——exec 的 IO 重定向对整个会话持久生效,shell 的 stderr
  // 会被永久丢进 /dev/null;bash 交互提示符与键入回显都走 stderr,曾因此导致
  // 「输入不可见、命令 stderr 全部丢失」(git-bash/WSL 实测复现,见 tmp/repro-echo.cjs)。
  '[ -n "${__nav133_fd:-}" ] || { exec {__nav133_fd}>&1; } 2>/dev/null',
  '__nav133_fire() { if [ -z "$COMP_LINE" ] && [ "$__nav133_emit" = 1 ]; then case "$BASH_COMMAND" in __nav133*|*__nav_e*|"trap "*) ;; *) __nav133_emit=0; __nav_c=$(printf %s "$BASH_COMMAND" | base64 2>/dev/null); printf "\\e]133;C;%s\\a" "$__nav_c" >&$__nav133_fd;; esac; fi; }',
  'trap __nav133_fire DEBUG',
  // nav-render <file> [mime]:把文件内容作为 OSC 1338 富内容块上报,GUI 视图按 MIME 渲染
  'nav-render() { local f="$1" m="$2"; if [ -z "$f" ] || [ ! -f "$f" ]; then echo "nav-render: file not found: $f" >&2; return 2; fi; if [ -z "$m" ]; then case "${f##*.}" in md|markdown) m=text/markdown;; json) m=application/json;; csv) m=text/csv;; png) m=image/png;; jpg|jpeg) m=image/jpeg;; svg) m=image/svg+xml;; *) m=text/plain;; esac; fi; printf "\\e]1338;%s;" "$m"; base64 "$f" 2>/dev/null | tr -d "\\n"; printf "\\a"; }',
  // 必须是 PROMPT_COMMAND 的最后一条:该赋值自身会触发一次 DEBUG(此时
  // emit=0 被静默跳过),执行完才置位;若后面还有语句,它们会以 emit=1
  // 触发 trap,产生幻影块
  '__nav133_emit=1',
].join('; ')
/**
 * PowerShell 提示符集成:PSReadLine 在执行前上报命令文本(C),prompt 函数在
 * 每次提示符处上报上一条命令的退出码(D)、提示符起点(A)与当前目录(OSC 9;9,
 * ConPTY 不会代报 cwd,GUI 补全/文件树的目录解析都依赖这条);同时注入
 * nav-render 函数上报 OSC 1338 富内容块。
 * 经 -Command 启动参数注入,不会作为输入回显进 scrollback。
 * 注意:这会覆盖用户 $PROFILE 里的自定义 prompt。
 *
 * 首两条把控制台输入/输出代码页切到 UTF-8(等效 chcp 65001,cmd 会话已如此)。
 * 中文 Windows 默认 OEM 代码页是 GBK(936),ConPTY 按该代码页解码子进程的
 * 字节输出再转 UTF-8 给终端——Node/pnpm 等输出 UTF-8 字节的 CLI 就会变成
 * 「鍚姩澶辫触」式乱码(UTF-8 字节被按 GBK 误读)。系统开启「Beta: 使用
 * UTF-8 提供全球语言支持」的机器代码页本就是 65001,不受影响。
 */
export const POWERSHELL_PROMPT_INTEGRATION =
  '[Console]::InputEncoding = [System.Text.Encoding]::UTF8; ' +
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ' +
  'function global:nav-render { param($f, $m) ' +
  'if (-not $f -or -not (Test-Path $f)) { Write-Host "nav-render: file not found: $f"; return } ' +
  'if (-not $m) { switch -Regex ([IO.Path]::GetExtension($f)) { ' +
  '"^\\.(md|markdown)$" { $m = "text/markdown" } "^\\.json$" { $m = "application/json" } ' +
  '"^\\.csv$" { $m = "text/csv" } "^\\.png$" { $m = "image/png" } ' +
  '"^\\.(jpg|jpeg)$" { $m = "image/jpeg" } "^\\.svg$" { $m = "image/svg+xml" } ' +
  'default { $m = "text/plain" } } } ' +
  '$b64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes((Resolve-Path $f).Path)); ' +
  '$s = [char]27; $b = [char]7; [Console]::Out.Write("$s]1338;$m;$b64$b") }; ' +
  'function global:prompt { ' +
  '$e = $global:LASTEXITCODE; ' +
  '$c = 0; if ($null -ne $e) { $c = $e }; ' +
  '$s = [char]27; $b = [char]7; ' +
  '$loc = (Get-Location).Path; ' +
  '[Console]::Out.Write("$s]133;D;$c$b$s]133;A$b$s]9;9;`"$loc`"$b"); ' +
  '"PS $loc> " }; ' +
  'if (Get-Module PSReadLine) { Set-PSReadLineKeyHandler -Chord Enter -ScriptBlock { param($key, $arg) ' +
  '$line = ""; $cursor = 0; [Microsoft.PowerShell.PSConsoleReadLine]::GetBufferState([ref]$line, [ref]$cursor); ' +
  'if ($line.Trim()) { $encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($line)); ' +
  '$s = [char]27; $b = [char]7; [Console]::Out.Write("$s]133;C;$encoded$b") }; ' +
  '[Microsoft.PowerShell.PSConsoleReadLine]::AcceptLine($key, $arg) } }'
/** 输入回显抑制窗口:写入后的这段时间内到达的输出视为回显,不驱动 tab 活动动画 */
const INPUT_ECHO_WINDOW_MS = 600
/** Terminal redraws emitted immediately after a PTY resize are layout feedback, not user activity. */
const RESIZE_REDRAW_WINDOW_MS = 250
export const POWERSHELL_STARTUP_GRACE_MS = 10_000
const POWERSHELL_PROMPT_MARKER = '\x1b]133;A'
const POWERSHELL_PROMPT_TAIL_LENGTH = POWERSHELL_PROMPT_MARKER.length + 1
// eslint-disable-next-line no-control-regex -- OSC 133 A can end in BEL or ST
const POWERSHELL_PROMPT_PATTERN = /\x1b\]133;A(?:\x07|\x1b\\)/
/** OSC 7: file://host/path(bash/WSL 注入 PROMPT_COMMAND 上报);OSC 9;9: PowerShell 注入 prompt 上报 */
const OSC_CWD_PATTERN =
  // eslint-disable-next-line no-control-regex -- 终端转义序列解析必须匹配控制字符
  /\x1b\]7;file:\/\/[^/\x07\x1b]*(\/[^\x07\x1b]*?)(?:\x07|\x1b\\)|\x1b\]9;9;"?([^"\x07\x1b]+?)"?(?:\x07|\x1b\\)/g

interface BaseSession {
  info: TerminalSessionInfo
  scrollback: string
  /** 未完整的 OSC 序列残片,等待下一帧数据拼接后再解析 */
  oscTail: string
  /** 最近一次用户输入时间,用于把紧随的回显标记为非活动输出 */
  lastInputAt?: number
  /** 最近一次尺寸调整时间,用于忽略 shell 因窗口变化产生的重绘活动 */
  lastResizeAt?: number
}

interface LocalSession extends BaseSession {
  type: 'pty'
  process: IPty
  request: TerminalCreateRequest
  startupTimer?: ReturnType<typeof setTimeout>
}

interface SshSession extends BaseSession {
  type: 'ssh'
  stream: ClientChannel
  connection: SshConnection
}

type TerminalSession = LocalSession | SshSession

type SessionPathTarget =
  { kind: 'local' | 'ssh'; path: string } | { kind: 'wsl'; path: string; distro: string }

/** 目录下载的递归清单:先 walk 求出 totalBytes,整棵树共用一个 operationId 发聚合进度 */
interface LocalDownloadManifest {
  /** 需要创建的目标目录(含空目录) */
  dirs: string[]
  files: { source: string; dest: string; size: number; name: string }[]
}

interface SftpDownloadManifest {
  dirs: string[]
  files: { remote: string; local: string; size: number; name: string }[]
}

interface SshConnection {
  id: string
  client: Client
  jumpClient?: Client
  profile: SshConnectionProfile
  sessions: Set<string>
  forwarder: TerminalPortForwarder
  sftp?: Promise<SFTPWrapper>
}

interface PendingHostKey {
  host: string
  port: number
  fingerprint: string
  timeout: ReturnType<typeof setTimeout>
  callback(accepted: boolean): void
}

type Broadcast = (channel: string, payload: unknown) => void

export class TerminalService {
  private readonly sessions = new Map<string, TerminalSession>()
  private readonly connections = new Map<string, SshConnection>()
  private readonly pendingHostKeys = new Map<string, PendingHostKey>()
  private readonly pendingCreates = new Map<string, AbortController>()
  private knownHosts: Record<string, string> | undefined
  private capabilitiesCache: TerminalCapabilities | undefined

  constructor(
    private readonly userDataPath: string,
    private readonly broadcast: Broadcast,
    private readonly host: TerminalServiceHost,
  ) {}

  public async getCapabilities(): Promise<TerminalCapabilities> {
    if (this.capabilitiesCache) return structuredClone(this.capabilitiesCache)
    const localShells: TerminalCapabilities['localShells'] = []
    const wslDistros: string[] = []

    if (this.host.platform === 'win32') {
      localShells.push({ kind: 'powershell', label: 'PowerShell', executable: 'powershell.exe' })
      localShells.push({ kind: 'cmd', label: 'Command Prompt', executable: 'cmd.exe' })
      const gitBash = await findGitBash(this.host)
      if (gitBash) localShells.push({ kind: 'git-bash', label: 'Git Bash', executable: gitBash })
      try {
        const raw = await this.host.executeFile('wsl.exe', ['--list', '--quiet'], {
          windowsHide: true,
        })
        const decoded = raw.includes(0) ? raw.toString('utf16le') : raw.toString('utf8')
        wslDistros.push(
          ...decoded
            .replace(/\0/g, '')
            .split(/\r?\n/)
            .map((item) => item.trim())
            .filter(Boolean),
        )
      } catch {
        // WSL is optional.
      }
    } else {
      const executable =
        this.host.environment.SHELL || (this.host.platform === 'darwin' ? '/bin/zsh' : '/bin/bash')
      localShells.push({ kind: 'system', label: path.basename(executable), executable })
    }

    this.capabilitiesCache = {
      platform: this.host.platform,
      localShells,
      wslDistros,
      sshAvailable: true,
    }
    return structuredClone(this.capabilitiesCache)
  }

  public listSessions(): TerminalSessionInfo[] {
    return [...this.sessions.values()].map((session) => ({ ...session.info }))
  }

  public attach(sessionId: string): TerminalSessionInfo | undefined {
    const session = this.sessions.get(sessionId)
    return session ? { ...session.info, scrollback: session.scrollback } : undefined
  }

  public async create(
    request: TerminalCreateRequest,
    credential?: (profile: SshConnectionProfile) => Promise<SshConnectionSecrets | undefined>,
  ): Promise<TerminalSessionInfo> {
    if (!Number.isInteger(request.cols) || !Number.isInteger(request.rows)) {
      throw new Error('Terminal dimensions are invalid')
    }
    if (request.kind !== 'ssh') return this.createPtySession(request)
    const controller = new AbortController()
    if (request.requestId) this.pendingCreates.set(request.requestId, controller)
    try {
      if (request.sshSecrets?.useStored) {
        const secrets = request.sshProfile && (await credential?.(request.sshProfile))
        if (controller.signal.aborted) throw new Error('SSH connection cancelled')
        if (!secrets) throw new Error('Please re-enter credentials for this SSH endpoint')
        request = {
          ...request,
          sshSecrets: { ...secrets, jumpSecret: request.sshSecrets.jumpSecret },
        }
      }
      return await this.createSshSession(request, controller.signal)
    } finally {
      if (request.requestId && this.pendingCreates.get(request.requestId) === controller) {
        this.pendingCreates.delete(request.requestId)
      }
    }
  }

  public cancelCreate(requestId: string): boolean {
    const controller = this.pendingCreates.get(requestId)
    if (!controller) return false
    this.pendingCreates.delete(requestId)
    controller.abort()
    return true
  }

  public async clone(sessionId: string, cols: number, rows: number): Promise<TerminalSessionInfo> {
    const session = this.sessions.get(sessionId)
    if (!session) throw new Error('Terminal session no longer exists')
    if (session.type === 'pty') return this.createPtySession({ ...session.request, cols, rows })
    return this.openSshShell(session.connection, cols, rows)
  }

  public getSshHost(sessionId: string): string {
    const session = this.requireSshSession(sessionId)
    if (session.info.status !== 'ready') throw new Error('SSH 会话未就绪')
    return session.connection.profile.host
  }

  public write(sessionId: string, data: string): void {
    const session = this.requireSession(sessionId)
    session.lastInputAt = this.host.now()
    if (session.type === 'pty') session.process.write(data)
    else session.stream.write(data)
  }

  /**
   * 渲染预设命令模板并把结果写进会话输入。
   *
   * 参数值在这里按**会话自己的** shell 家族转义：家族由主进程从会话类型与启动
   * 参数推导，渲染层传不进来，也就无法谎报或漏转义。这是 L2 相对 L1 的关键
   * 差别——参数值由用户在表单里填，等于把可注入文本拼进命令。
   */
  public runSessionCommand(
    sessionId: string,
    request: { command: string; cwd?: string; values?: Record<string, string> },
  ): void {
    const session = this.requireSession(sessionId)
    const family = this.shellFamilyForSession(session)
    const command = buildShellCommand(
      interpolateCommandTemplate(request.command, request.values ?? {}, family),
      request.cwd,
      family,
    )
    if (!command) return
    this.write(sessionId, `${command}\r`)
  }

  /** 从会话自身推导 shell 家族；system/缺省本地 shell 再按宿主平台校准 */
  private shellFamilyForSession(session: TerminalSession): ShellFamily {
    return shellFamilyFor(
      session.info.kind,
      session.type === 'pty' ? session.request.localShell : undefined,
      this.host.platform,
    )
  }

  public resize(sessionId: string, cols: number, rows: number): void {
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 2 || rows < 1) return
    // ResizeObserver callbacks can arrive after a tab/pane has closed its session.
    // Resizing is best-effort, so a missing session is an expected lifecycle race.
    const session = this.sessions.get(sessionId)
    if (!session) return
    session.lastResizeAt = this.host.now()
    if (session.type === 'pty') session.process.resize(cols, rows)
    else session.stream.setWindow(rows, cols, 0, 0)
  }

  public async close(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId)
    if (!session) return
    this.sessions.delete(sessionId)
    if (session.type === 'pty') {
      this.clearPtyStartup(session)
      session.process.kill()
      return
    }
    session.stream.close()
    await this.releaseSshConnection(session.connection, sessionId)
  }

  public async closeAll(): Promise<void> {
    for (const controller of this.pendingCreates.values()) controller.abort()
    this.pendingCreates.clear()
    await Promise.all([...this.sessions.keys()].map((id) => this.close(id)))
    for (const pending of this.pendingHostKeys.values()) {
      this.host.clearTimeout(pending.timeout)
      pending.callback(false)
    }
    this.pendingHostKeys.clear()
  }

  public async respondToHostKey(requestId: string, accepted: boolean): Promise<void> {
    const pending = this.pendingHostKeys.get(requestId)
    if (!pending) return
    this.pendingHostKeys.delete(requestId)
    this.host.clearTimeout(pending.timeout)
    if (accepted) {
      try {
        const knownHosts = await this.loadKnownHosts()
        knownHosts[hostKey(pending.host, pending.port)] = pending.fingerprint
        await this.host.fileSystem.mkdir(this.userDataPath, { recursive: true })
        await this.host.fileSystem.writeFile(
          this.knownHostsPath(),
          JSON.stringify(knownHosts, null, 2),
          'utf8',
        )
      } catch (error) {
        pending.callback(false)
        throw error
      }
    }
    pending.callback(accepted)
  }

  public async listSshConfigProfiles(): Promise<SshConnectionProfile[]> {
    const configPath = path.join(this.host.homedir(), '.ssh', 'config')
    try {
      return parseSshConfig(
        await this.host.fileSystem.readFile(configPath, 'utf8'),
        this.host.homedir(),
        this.host.username(),
      )
    } catch {
      return []
    }
  }

  public async listSftp(sessionId: string, remotePath: string): Promise<SftpEntry[]> {
    const sftp = await this.getSftp(sessionId)
    const entries = await new Promise<
      Awaited<ReturnType<SFTPWrapper['readdir']>> extends never ? never : any[]
    >((resolve, reject) => {
      sftp.readdir(remotePath || '.', (error, list) => (error ? reject(error) : resolve(list)))
    })
    return entries
      .filter((entry) => entry.filename !== '.' && entry.filename !== '..')
      .map((entry) => ({
        name: entry.filename,
        path: path.posix.join(remotePath || '.', entry.filename),
        directory: entry.attrs.isDirectory(),
        size: entry.attrs.size,
        modifiedAt: entry.attrs.mtime * 1000,
        mode: entry.attrs.mode,
      }))
      .sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name))
  }

  public async sftpStat(sessionId: string, remotePath: string): Promise<SftpEntry | null> {
    const sftp = await this.getSftp(sessionId)
    try {
      const attrs = await sftpStat(sftp, remotePath)
      return {
        name: path.posix.basename(remotePath),
        path: remotePath,
        directory: attrs.isDirectory(),
        size: attrs.size,
        modifiedAt: attrs.mtime * 1000,
        mode: attrs.mode,
      }
    } catch {
      return null
    }
  }

  /**
   * 在会话上下文中解析路径并取属性,用于把输出里的路径候选确认为真实文件/目录。
   *
   * 三种通道:本机走 `fs`、WSL 走 `wsl.exe` 转发、SSH 走 SFTP。路径按会话类型
   * 解析(本机 Windows 语义,WSL/SSH POSIX 语义),相对路径以会话运行时 cwd 为基准。
   */
  public async statSessionPath(
    sessionId: string,
    rawPath: string,
  ): Promise<TerminalPathStat | null> {
    const session = this.sessions.get(sessionId)
    if (!session) return null
    const target = this.resolveSessionPath(session, rawPath)
    if (!target) return null

    const missing: TerminalPathStat = {
      exists: false,
      directory: false,
      resolvedPath: target.path,
      size: 0,
    }
    try {
      if (target.kind === 'ssh') {
        const entry = await this.sftpStat(sessionId, target.path)
        return entry
          ? { exists: true, directory: entry.directory, resolvedPath: entry.path, size: entry.size }
          : missing
      }
      if (target.kind === 'wsl') {
        // `%F` 给出类型文本(regular file / directory),避免依赖 stat 的数值位。
        // 路径内联进脚本并按 POSIX 单引号转义: wsl.exe -- 经 interop 传参时
        // sh -c 的位置参数($1)会丢失(实测), 无法用 "$1" 传路径
        const quoted = quoteShellArg(target.path, 'posix')
        const output = await this.wslExec(target.distro, `stat -c '%F|%s' -- ${quoted}`, [])
        const [type, sizeText] = output.trim().split('|')
        const size = Number.parseInt(sizeText ?? '', 10)
        return {
          exists: true,
          directory: type === 'directory',
          resolvedPath: target.path,
          size: Number.isFinite(size) ? size : 0,
        }
      }
      const stats = await this.host.fileSystem.stat(target.path)
      return {
        exists: true,
        directory: stats.isDirectory(),
        resolvedPath: target.path,
        size: stats.size,
      }
    } catch {
      return missing
    }
  }

  /**
   * 读取会话上下文中的一个文件,回传可直接交给富内容渲染器的 MIME + base64。
   *
   * 上限 `maxBytes` 由调用方给出:预览不需要整个文件,二进制大文件读全量既慢又占内存。
   */
  public async readSessionPath(
    sessionId: string,
    rawPath: string,
    maxBytes = 512 * 1024,
  ): Promise<TerminalPathRead | null> {
    const session = this.sessions.get(sessionId)
    if (!session) return null
    const target = this.resolveSessionPath(session, rawPath)
    if (!target || !isTerminalPreviewSupported(target.path)) return null

    try {
      let buffer: Buffer
      let size: number
      if (target.kind === 'ssh') {
        const sftp = await this.getSftp(sessionId)
        const stat = await this.sftpStat(sessionId, target.path)
        if (!stat || stat.directory) return null
        size = stat.size
        buffer = await new Promise<Buffer>((resolve, reject) => {
          const chunks: Buffer[] = []
          const stream = sftp.createReadStream(target.path, {
            start: 0,
            end: Math.max(0, maxBytes - 1),
          })
          stream.on('data', (chunk: Buffer) => chunks.push(chunk))
          stream.on('error', reject)
          stream.on('end', () => resolve(Buffer.concat(chunks)))
        })
      } else if (target.kind === 'wsl') {
        const stat = await this.statSessionPath(sessionId, rawPath)
        if (!stat?.exists || stat.directory) return null
        size = stat.size
        // head -c 直接截断,避免把整个大文件从 WSL 拉到 Windows 侧
        buffer = await this.wslExecBuffer(
          target.distro,
          `head -c ${Math.max(1, Math.floor(maxBytes))} -- ${quoteShellArg(target.path, 'posix')}`,
          [],
        )
      } else {
        const stats = await this.host.fileSystem.stat(target.path)
        if (stats.isDirectory()) return null
        size = stats.size
        const handle = await this.host.fileSystem.open(target.path, 'r')
        try {
          const chunk = Buffer.alloc(Math.min(maxBytes, size))
          const { bytesRead } = await handle.read(chunk, 0, chunk.length, 0)
          buffer = chunk.subarray(0, bytesRead)
        } finally {
          await handle.close()
        }
      }
      return {
        mime: mimeFromPath(target.path),
        data: buffer.toString('base64'),
        size,
        truncated: size > maxBytes,
      }
    } catch {
      return null
    }
  }

  /**
   * 列出会话上下文中的一个目录,供文件树面板使用。
   *
   * 与 `statSessionPath` / `readSessionPath` 共用路径解析与三通道(本机 fs、
   * WSL 转发、SSH SFTP),条目类型统一为 `SftpEntry`。列不出来返回 null,
   * 由面板决定怎么提示。
   */
  public async listSessionPath(
    sessionId: string,
    rawPath: string,
  ): Promise<TerminalSessionDir | null> {
    const session = this.sessions.get(sessionId)
    if (!session) return null
    const target = this.resolveSessionPath(session, rawPath)
    if (!target) return null

    try {
      if (target.kind === 'ssh') {
        const entries = await this.listSftp(sessionId, target.path)
        return { resolvedPath: target.path, ...limitDirectoryEntries(entries) }
      }
      if (target.kind === 'wsl') {
        if (!target.distro) return null
        // 单次 find 同时取类型/大小/时间,省掉逐条 stat 的跨系统往返(GNU find 各发行版都有)
        const output = await this.wslExec(
          target.distro,
          `find ${quoteShellArg(target.path, 'posix')} -mindepth 1 -maxdepth 1 -printf '%y	%s	%T@	%f
'`,
          [],
        )
        const entries = parseFindListing(output, target.path)
        return { resolvedPath: target.path, ...limitDirectoryEntries(entries) }
      }
      const names = await this.host.fileSystem.readdir(target.path)
      const truncated = names.length > MAX_DIR_ENTRIES
      const entries = await Promise.all(
        names.slice(0, MAX_DIR_ENTRIES).map(async (name) => {
          const entryPath = path.win32.join(target.path, name)
          try {
            const stats = await this.host.fileSystem.stat(entryPath)
            return {
              name,
              path: entryPath,
              directory: stats.isDirectory(),
              size: stats.size,
              modifiedAt: stats.mtimeMs,
              mode: stats.mode,
            }
          } catch {
            // 权限不足或文件在列表期间已消失:仍列出条目,不拖垮整个目录
            return { name, path: entryPath, directory: false, size: 0, modifiedAt: 0, mode: 0 }
          }
        }),
      )
      return { resolvedPath: target.path, entries: sortDirectoryEntries(entries), truncated }
    } catch {
      return null
    }
  }

  /** 把输出里的路径候选解析成「会话语义下的绝对路径」 */
  private resolveSessionPath(session: TerminalSession, rawPath: string): SessionPathTarget | null {
    const trimmed = rawPath.trim()
    if (!trimmed) return null

    const kind = session.info.kind
    if (kind === 'ssh') {
      const cwd = session.info.cwd || '/'
      return {
        kind,
        path: path.posix.isAbsolute(trimmed)
          ? path.posix.normalize(trimmed)
          : path.posix.resolve(cwd, expandHomePosix(trimmed)),
      }
    }
    if (kind === 'wsl') {
      const distro = (session as LocalSession).request.wslDistro
      if (!distro) return null
      const cwd = session.info.cwd
      // cwd 未知(非 bash shell 或首个提示符之前)时不能用 path.posix.resolve:
      // 它会把宿主(Windows)进程 cwd 拼进结果,该路径在 WSL 内不存在,
      // find/stat 必然失败(文件树报 "unable to list directory" 的来源)。
      // 此时保留相对路径,交给 WSL shell 在自己的起始目录解析。
      if (!cwd && !path.posix.isAbsolute(trimmed)) {
        return { kind, distro, path: expandHomePosix(trimmed) || '.' }
      }
      return {
        kind,
        distro,
        path: path.posix.isAbsolute(trimmed)
          ? path.posix.normalize(trimmed)
          : path.posix.resolve(cwd ?? '~', expandHomePosix(trimmed)),
      }
    }
    // 本机:cwd 已由 normalizeMsysPath 统一成 Windows 路径
    const cwd = session.info.cwd || this.host.homedir()
    const expanded = expandHome(trimmed, this.host.homedir())
    return {
      kind: 'local',
      path: path.win32.isAbsolute(expanded)
        ? path.win32.normalize(expanded)
        : path.win32.resolve(cwd, expanded),
    }
  }

  /**
   * 在 WSL 发行版内执行一段 sh 脚本。
   *
   * 参数以 `$1` 传入而不是拼进脚本字符串,避免对路径做 shell 转义——
   * 这是唯一需要小心的地方:路径来自终端输出,属于不可信输入。
   */
  private async wslExec(distro: string, script: string, args: string[]): Promise<string> {
    return (await this.wslExecBuffer(distro, script, args)).toString('utf8')
  }

  private async wslExecBuffer(distro: string, script: string, args: string[]): Promise<Buffer> {
    return this.host.executeFile(
      'wsl.exe',
      ['--distribution', distro, '--', 'sh', '-c', script, 'sh', ...args],
      { maxBuffer: WSL_OUTPUT_MAX_BYTES },
    )
  }

  public async sftpMkdir(sessionId: string, remotePath: string): Promise<void> {
    const sftp = await this.getSftp(sessionId)
    try {
      await sftpMkdir(sftp, remotePath)
    } catch (error) {
      const existing = await sftpStat(sftp, remotePath).catch(() => null)
      if (!existing?.isDirectory()) throw error
    }
  }

  public async sftpRename(sessionId: string, oldPath: string, newPath: string): Promise<void> {
    const sftp = await this.getSftp(sessionId)
    await new Promise<void>((resolve, reject) =>
      sftp.rename(oldPath, newPath, (error) => (error ? reject(error) : resolve())),
    )
  }

  public async sftpRemove(sessionId: string, remotePath: string): Promise<void> {
    const sftp = await this.getSftp(sessionId)
    await removeRemoteRecursive(sftp, remotePath)
  }

  public async sftpUpload(
    sessionId: string,
    localPaths: string[],
    remoteDirectory: string,
  ): Promise<void> {
    const sftp = await this.getSftp(sessionId)
    for (const localPath of localPaths) {
      await this.uploadEntry(
        sftp,
        sessionId,
        localPath,
        path.posix.join(remoteDirectory, path.basename(localPath)),
      )
    }
  }

  public async sftpDownload(
    sessionId: string,
    remotePath: string,
    localPath: string,
  ): Promise<void> {
    const sftp = await this.getSftp(sessionId)
    await this.downloadEntry(sftp, sessionId, remotePath, localPath)
  }

  /**
   * 会话文件下载(三通道统一入口):本机/WSL/SSH 按会话语义解析路径后落盘到本地。
   * 目录递归复制;WSL 经 tar 流式打包传输,规避 wsl.exe 输出上限与编码问题。
   */
  public async downloadSessionPath(
    sessionId: string,
    rawPath: string,
    localPath: string,
  ): Promise<void> {
    const session = this.sessions.get(sessionId)
    if (!session) throw new Error('终端会话不存在')
    const target = this.resolveSessionPath(session, rawPath)
    if (!target) throw new Error('路径无法解析')

    if (target.kind === 'local') {
      const stats = await this.host.fileSystem.stat(target.path)
      if (!stats.isDirectory()) {
        await this.downloadLocalFile(sessionId, target.path, localPath, stats.size)
        return
      }
      // 本机目录:copyFile 没有字节级回调,先递归预 stat 求出总量,
      // 整棵树共用一个 operationId,每完成一个文件发一次聚合进度
      const manifest: LocalDownloadManifest = { dirs: [], files: [] }
      await this.collectLocalManifest(target.path, localPath, manifest)
      const totalBytes = manifest.files.reduce((sum, file) => sum + file.size, 0)
      const operationId = this.host.createId('sftp')
      const rootName = path.basename(target.path)
      this.emitTransfer({
        sessionId,
        operationId,
        direction: 'download',
        name: rootName,
        transferred: 0,
        total: totalBytes,
        status: 'running',
      })
      let completed = 0
      let currentName = rootName
      try {
        for (const dir of manifest.dirs) {
          await this.host.fileSystem.mkdir(dir, { recursive: true })
        }
        for (const file of manifest.files) {
          currentName = file.name
          await this.host.fileSystem.copyFile(file.source, file.dest)
          completed += file.size
          this.emitTransfer({
            sessionId,
            operationId,
            direction: 'download',
            name: file.name,
            transferred: completed,
            total: totalBytes,
            status: 'running',
          })
        }
      } catch (error) {
        this.emitTransfer({
          sessionId,
          operationId,
          direction: 'download',
          name: currentName,
          transferred: completed,
          total: totalBytes,
          status: 'error',
          error: error instanceof Error ? error.message : String(error),
        })
        throw error
      }
      this.emitTransfer({
        sessionId,
        operationId,
        direction: 'download',
        name: rootName,
        transferred: totalBytes,
        total: totalBytes,
        status: 'success',
      })
      return
    }

    if (target.kind === 'wsl') {
      // tar 经管道流式写本地临时文件,不经内存缓冲(规避 execFile maxBuffer 上限);
      // 没有字节级回调,先用 du -sb 估算总量让进度条有值,失败则退化为不定态
      const operationId = this.host.createId('sftp')
      const downloadName = path.posix.basename(target.path) || target.path
      let totalBytes = 0
      try {
        const duOutput = await this.wslExec(
          target.distro,
          `du -sb -- ${quoteShellArg(target.path, 'posix')}`,
          [],
        )
        const parsed = Number.parseInt(duOutput.split(/\s/, 1)[0] ?? '', 10)
        if (Number.isFinite(parsed) && parsed > 0) totalBytes = parsed
      } catch {
        totalBytes = 0
      }
      this.emitTransfer({
        sessionId,
        operationId,
        direction: 'download',
        name: downloadName,
        transferred: 0,
        total: totalBytes,
        status: 'running',
      })
      const tarPath = `${localPath}.navtools.tar`
      try {
        // -C 到父目录后只打包 basename:归档不含绝对路径,解包结构与 SSH/本机一致
        // (<父目录>/<名>/...),不再镜像 home/user/... 整棵路径;病态文件名由 tar 结构保证完整
        const parentDir = path.posix.dirname(target.path)
        const baseName = path.posix.basename(target.path)
        const script = baseName
          ? `tar -cf - -C ${quoteShellArg(parentDir, 'posix')} ${quoteShellArg(baseName, 'posix')}`
          : `tar -cf - ${quoteShellArg(target.path, 'posix')}`
        await this.host.pipeOutputToFile(
          'wsl.exe',
          ['--distribution', target.distro, '--', 'sh', '-c', script],
          tarPath,
        )
        const destParent = path.dirname(localPath)
        await this.extractTarToDirectory(tarPath, destParent)
        // 保存对话框里改过名时落盘的是原 basename,尽力改名成用户所选(目标已存在则保留原名)
        if (baseName && baseName !== path.basename(localPath)) {
          await this.host.fileSystem
            .rename(path.join(destParent, baseName), localPath)
            .catch(() => undefined)
        }
      } catch (error) {
        this.emitTransfer({
          sessionId,
          operationId,
          direction: 'download',
          name: downloadName,
          transferred: 0,
          total: totalBytes,
          status: 'error',
          error: error instanceof Error ? error.message : String(error),
        })
        throw error
      } finally {
        await this.host.fileSystem.rm(tarPath, { force: true }).catch(() => undefined)
      }
      this.emitTransfer({
        sessionId,
        operationId,
        direction: 'download',
        name: downloadName,
        transferred: totalBytes,
        total: totalBytes,
        status: 'success',
      })
      return
    }

    const sftp = await this.getSftp(sessionId)
    await this.downloadEntry(sftp, sessionId, target.path, localPath)
  }

  /**
   * 会话文件重命名(三通道统一入口):本机走 fs.rename、WSL 走 mv 转发、SSH 走 SFTP。
   * 新旧路径都按同一会话语义解析,因此必然落在同一通道;新路径的合法性由渲染层校验。
   */
  public async renameSessionPath(
    sessionId: string,
    oldPath: string,
    newPath: string,
  ): Promise<void> {
    const session = this.sessions.get(sessionId)
    if (!session) throw new Error('终端会话不存在')
    const source = this.resolveSessionPath(session, oldPath)
    const target = this.resolveSessionPath(session, newPath)
    if (!source || !target) throw new Error('路径无法解析')

    if (source.kind === 'local') {
      await this.host.fileSystem.rename(source.path, target.path)
      return
    }
    if (source.kind === 'wsl') {
      await this.wslExec(
        source.distro,
        `mv -- ${quoteShellArg(source.path, 'posix')} ${quoteShellArg(target.path, 'posix')}`,
        [],
      )
      return
    }
    await this.sftpRename(sessionId, source.path, target.path)
  }

  /**
   * 会话文件删除(三通道统一入口):directory 为 true 时递归删除整个目录。
   * 本机走 fs.rm、WSL 走 rm 转发、SSH 走 SFTP 递归删除;目标不存在时抛错,由面板提示。
   */
  public async deleteSessionPath(
    sessionId: string,
    rawPath: string,
    directory: boolean,
  ): Promise<void> {
    const session = this.sessions.get(sessionId)
    if (!session) throw new Error('终端会话不存在')
    const target = this.resolveSessionPath(session, rawPath)
    if (!target) throw new Error('路径无法解析')

    if (target.kind === 'local') {
      await this.host.fileSystem.rm(target.path, { recursive: directory })
      return
    }
    if (target.kind === 'wsl') {
      const quoted = quoteShellArg(target.path, 'posix')
      await this.wslExec(target.distro, directory ? `rm -r -- ${quoted}` : `rm -- ${quoted}`, [])
      return
    }
    await this.sftpRemove(sessionId, target.path)
  }

  /** 用系统 tar 从流中提取(Windows 10+ 自带 bsdtar;WSL 场景宿主必有 tar) */
  private async extractTarToDirectory(tarPath: string, destDir: string): Promise<void> {
    await this.host.fileSystem.mkdir(destDir, { recursive: true })
    await this.host.executeFile('tar', ['-xf', tarPath, '-C', destDir], {
      maxBuffer: WSL_OUTPUT_MAX_BYTES,
    })
  }

  public async startForward(sessionId: string, rule: PortForwardRule): Promise<void> {
    const session = this.requireSshSession(sessionId)
    await session.connection.forwarder.start(rule)
  }

  public async stopForward(sessionId: string, ruleId: string): Promise<void> {
    const session = this.requireSshSession(sessionId)
    await session.connection.forwarder.stop(ruleId)
  }

  private createPtySession(request: TerminalCreateRequest): TerminalSessionInfo {
    const launch = resolvePtyLaunch(request, this.host)
    const spawnCwd = validCwd(request.cwd, this.host)
    const initialCwd = request.kind === 'wsl' ? request.cwd?.trim() || undefined : spawnCwd
    const waitForPrompt = request.kind === 'local' && request.localShell === 'powershell'
    const id = this.host.createId('term')
    const info: TerminalSessionInfo = {
      id,
      kind: request.kind,
      title: launch.title,
      status: waitForPrompt ? 'connecting' : 'ready',
      ...(initialCwd ? { cwd: initialCwd } : {}),
    }
    const processHandle = this.host.spawnPty(launch.executable, launch.args, {
      name: 'xterm-256color',
      cols: Math.max(2, request.cols),
      rows: Math.max(1, request.rows),
      cwd: spawnCwd,
      env: ptyEnvironment(request, this.host.environment),
    })
    const session: LocalSession = {
      type: 'pty',
      info,
      scrollback: '',
      oscTail: '',
      process: processHandle,
      request: { ...request },
    }
    this.sessions.set(id, session)
    if (waitForPrompt) {
      session.startupTimer = this.host.setTimeout(() => {
        if (this.sessions.get(id) !== session || info.status !== 'connecting') return
        info.startupDelayed = true
        this.emitStatus(session)
      }, POWERSHELL_STARTUP_GRACE_MS)
    }
    processHandle.onData((data) => this.handleOutput(session, data))
    processHandle.onExit(({ exitCode }) => {
      if (!this.sessions.has(id)) return
      this.clearPtyStartup(session)
      session.info.status = exitCode === 0 ? 'closed' : 'error'
      this.emitStatus(session, undefined, exitCode)
    })
    this.emitStatus(session)
    return { ...info }
  }

  private clearPtyStartup(session: LocalSession): void {
    if (session.startupTimer !== undefined) this.host.clearTimeout(session.startupTimer)
    delete session.startupTimer
    delete session.info.startupDelayed
  }

  private async createSshSession(
    request: TerminalCreateRequest,
    signal: AbortSignal,
  ): Promise<TerminalSessionInfo> {
    const profile = request.sshProfile
    if (!profile) throw new Error('SSH connection profile is required')
    // 相同连接参数复用存活连接:同一 tab 的分割终端共享登录状态,
    // 一条连接断开/恢复对所有复用它的会话同时生效。
    const reused = this.findReusableConnection(profile)
    const connection =
      reused ?? (await this.openSshConnection(profile, request.sshSecrets ?? {}, signal))
    try {
      const session = await this.openSshShell(
        connection,
        request.cols,
        request.rows,
        signal,
        profile.initialDirectory,
      )
      void connection.forwarder.startEnabled(profile.forwards)
      return session
    } catch (error) {
      if (!reused) {
        connection.client.end()
        connection.jumpClient?.end()
        this.connections.delete(connection.id)
      }
      throw error
    }
  }

  private findReusableConnection(profile: SshConnectionProfile): SshConnection | undefined {
    const key = sshConnectionKey(profile)
    for (const connection of this.connections.values()) {
      if (sshConnectionKey(connection.profile) === key) return connection
    }
    return undefined
  }

  private async openSshConnection(
    profile: SshConnectionProfile,
    secrets: SshConnectionSecrets,
    signal: AbortSignal,
  ): Promise<SshConnection> {
    validateSshProfile(profile)
    let jumpClient: Client | undefined
    let sock: ClientChannel | undefined
    if (profile.proxyJump.trim()) {
      const jumpProfile = await this.resolveJumpProfile(profile.proxyJump, profile)
      // ProxyJump is a separate endpoint. Never forward the destination password to it.
      const jumpSecrets =
        jumpProfile.authMethod === 'private-key'
          ? { passphrase: secrets.jumpSecret }
          : { password: secrets.jumpSecret }
      jumpClient = await this.connectClient(jumpProfile, jumpSecrets, undefined, signal)
      try {
        sock = await openForwardSocket(jumpClient, profile, signal)
      } catch (error) {
        jumpClient.end()
        throw error
      }
    }

    let client: Client
    try {
      client = await this.connectClient(profile, secrets, sock, signal)
    } catch (error) {
      jumpClient?.end()
      throw error
    }
    const connectionId = this.host.createId('ssh-connection')
    const connection: SshConnection = {
      id: connectionId,
      client,
      jumpClient,
      profile: structuredClone(profile),
      sessions: new Set(),
      forwarder: this.host.createPortForwarder(client, connectionId, (event) =>
        this.broadcast('terminal-forward-status', event),
      ),
    }
    this.connections.set(connectionId, connection)
    client.once('close', () => {
      for (const sessionId of connection.sessions) {
        const session = this.sessions.get(sessionId)
        if (session) {
          session.info.status = 'closed'
          this.emitStatus(session, 'SSH connection closed')
        }
      }
      void connection.forwarder.stopAll()
      connection.jumpClient?.end()
      this.connections.delete(connection.id)
    })
    return connection
  }

  private async connectClient(
    profile: SshConnectionProfile,
    secrets: SshConnectionSecrets,
    sock?: ClientChannel,
    signal?: AbortSignal,
  ): Promise<Client> {
    const options = await this.createConnectConfig(profile, secrets, sock)
    throwIfAborted(signal)
    return new Promise((resolve, reject) => {
      const client = this.host.createSshClient()
      let settled = false
      const cleanup = () => {
        this.host.clearTimeout(timeout)
        signal?.removeEventListener('abort', abort)
      }
      const fail = (error: Error) => {
        if (settled) return
        settled = true
        cleanup()
        reject(error)
      }
      const abort = () => {
        fail(connectionCancelledError())
        client.destroy()
      }
      const timeout = this.host.setTimeout(() => {
        if (settled) return
        settled = true
        cleanup()
        client.destroy()
        reject(new Error(`SSH connection to ${profile.host}:${profile.port} timed out`))
      }, SSH_CONNECT_TIMEOUT_MS)
      client.once('ready', () => {
        if (settled) return
        settled = true
        cleanup()
        resolve(client)
      })
      client.once('error', fail)
      client.once('close', () =>
        fail(new Error(`SSH connection to ${profile.host}:${profile.port} closed before ready`)),
      )
      signal?.addEventListener('abort', abort, { once: true })
      if (signal?.aborted) {
        abort()
        return
      }
      try {
        client.connect(options)
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  private async createConnectConfig(
    profile: SshConnectionProfile,
    secrets: SshConnectionSecrets,
    sock?: ClientChannel,
  ): Promise<ConnectConfig> {
    const hostVerifier: HostVerifier = (key, callback) =>
      void this.verifyHostKey(profile.host, profile.port, key, callback)
    const options: ConnectConfig = {
      host: profile.host,
      port: profile.port,
      username: profile.username,
      readyTimeout: 20_000,
      keepaliveInterval: 15_000,
      keepaliveCountMax: 3,
      hostVerifier,
    }
    if (sock) options.sock = sock
    if (profile.authMethod === 'password') options.password = secrets.password
    else if (profile.authMethod === 'private-key') {
      if (!profile.privateKeyPath) throw new Error('Private key path is required')
      options.privateKey = await this.host.fileSystem.readFile(
        expandHome(profile.privateKeyPath, this.host.homedir()),
      )
      if (secrets.passphrase) options.passphrase = secrets.passphrase
    } else {
      options.agent = this.host.environment.SSH_AUTH_SOCK || '\\\\.\\pipe\\openssh-ssh-agent'
    }
    return options
  }

  private async verifyHostKey(
    host: string,
    port: number,
    key: Buffer,
    callback: (accepted: boolean) => void,
  ): Promise<void> {
    const fingerprint = `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`
    const knownHosts = await this.loadKnownHosts()
    const expected = knownHosts[hostKey(host, port)]
    if (expected === fingerprint) {
      callback(true)
      return
    }
    if (expected) {
      this.broadcast('terminal-host-key-mismatch', {
        host,
        port,
        expected,
        actual: fingerprint,
      } satisfies HostKeyMismatchEvent)
      callback(false)
      return
    }
    const requestId = this.host.createId('host-key')
    const timeout = this.host.setTimeout(() => {
      const pending = this.pendingHostKeys.get(requestId)
      if (!pending) return
      this.pendingHostKeys.delete(requestId)
      pending.callback(false)
    }, HOST_KEY_RESPONSE_TIMEOUT_MS)
    this.pendingHostKeys.set(requestId, { host, port, fingerprint, timeout, callback })
    this.broadcast('terminal-host-key-prompt', {
      requestId,
      host,
      port,
      fingerprint,
    } satisfies HostKeyPromptEvent)
  }

  private async openSshShell(
    connection: SshConnection,
    cols: number,
    rows: number,
    signal?: AbortSignal,
    initialDirectory?: string,
  ): Promise<TerminalSessionInfo> {
    throwIfAborted(signal)
    const stream = await new Promise<ClientChannel>((resolve, reject) => {
      let settled = false
      const cleanup = () => {
        this.host.clearTimeout(timeout)
        signal?.removeEventListener('abort', abort)
      }
      const abort = () => {
        if (settled) return
        settled = true
        cleanup()
        reject(connectionCancelledError())
      }
      const timeout = this.host.setTimeout(() => {
        if (settled) return
        settled = true
        cleanup()
        reject(
          new Error(`SSH shell on ${connection.profile.host}:${connection.profile.port} timed out`),
        )
      }, SSH_CHANNEL_TIMEOUT_MS)
      signal?.addEventListener('abort', abort, { once: true })
      if (signal?.aborted) {
        abort()
        return
      }
      connection.client.shell(
        { term: 'xterm-256color', cols: Math.max(2, cols), rows: Math.max(1, rows) },
        (error, channel) => {
          if (settled) {
            channel?.close()
            return
          }
          settled = true
          cleanup()
          if (error) reject(error)
          else resolve(channel)
        },
      )
    })
    const directory = (initialDirectory ?? connection.profile.initialDirectory).trim()
    const id = this.host.createId('term')
    const info: TerminalSessionInfo = {
      id,
      kind: 'ssh',
      title: connection.profile.name,
      status: 'ready',
      sshConnectionId: connection.id,
      profileId: connection.profile.id,
      ...(directory ? { cwd: directory } : {}),
    }
    const session: SshSession = {
      type: 'ssh',
      info,
      scrollback: '',
      oscTail: '',
      stream,
      connection,
    }
    this.sessions.set(id, session)
    connection.sessions.add(id)
    stream.on('data', (data: Buffer) => this.handleOutput(session, data.toString('utf8')))
    stream.stderr.on('data', (data: Buffer) => this.handleOutput(session, data.toString('utf8')))
    stream.once('close', () => {
      if (!this.sessions.has(id)) return
      session.info.status = 'closed'
      this.emitStatus(session)
      void this.releaseSshConnection(connection, id)
    })
    // 不再向 shell 注入 PROMPT_COMMAND 启动命令:注入文本会被回显/写进 scrollback,
    // 恢复终端时被当作奇怪打印再次回放。cwd 上报只保留 PTY 的环境变量注入。
    if (directory) stream.write(`cd -- ${shellQuote(directory)}\r`)
    this.emitStatus(session)
    return { ...info }
  }

  private async releaseSshConnection(connection: SshConnection, sessionId: string): Promise<void> {
    connection.sessions.delete(sessionId)
    if (connection.sessions.size > 0) return
    await connection.forwarder.stopAll()
    connection.client.end()
    connection.jumpClient?.end()
    this.connections.delete(connection.id)
  }

  private handleOutput(session: TerminalSession, data: string): void {
    const firstPowerShellPrompt =
      session.type === 'pty' &&
      session.startupTimer !== undefined &&
      POWERSHELL_PROMPT_PATTERN.test(
        session.scrollback.slice(-POWERSHELL_PROMPT_TAIL_LENGTH) + data,
      )
    session.scrollback = (session.scrollback + data).slice(-MAX_SCROLLBACK_CHARS)
    this.trackCwd(session, data)
    if (firstPowerShellPrompt) {
      this.clearPtyStartup(session)
      session.info.status = 'ready'
      this.emitStatus(session)
    }
    // 紧随用户输入到达的输出基本是终端回显,标记 activity:false,
    // 渲染层据此跳过 tab 忙碌动画,只有真实输出才驱动活动状态
    const now = this.host.now()
    const followsInput =
      session.lastInputAt !== undefined && now - session.lastInputAt <= INPUT_ECHO_WINDOW_MS
    const followsResize =
      session.lastResizeAt !== undefined && now - session.lastResizeAt <= RESIZE_REDRAW_WINDOW_MS
    const activity = !followsInput && !followsResize
    this.broadcast('terminal-output', { sessionId: session.info.id, data, activity })
  }

  /**
   * 从终端输出里解析 OSC 7(file://host/path,bash/WSL/SSH 注入 PROMPT_COMMAND 上报)
   * 与 OSC 9;9(ConPTY 风格),把 cwd 记到会话上并广播 'terminal-cwd'。
   * 序列可能跨数据帧,未完整的残片存进 oscTail 下次拼接。
   */
  private trackCwd(session: TerminalSession, data: string): void {
    const text = session.oscTail + data
    session.oscTail = ''
    let cwd: string | undefined
    for (const match of text.matchAll(OSC_CWD_PATTERN)) {
      cwd = match[1] ?? match[2]
    }
    const tailStart = text.lastIndexOf('\x1b]')
    if (tailStart >= 0) {
      const tail = text.slice(tailStart)
      if (!tail.includes('\x07') && !tail.includes('\x1b\\')) {
        session.oscTail = tail.slice(0, 256)
      }
    }
    if (!cwd) return
    try {
      cwd = decodeURIComponent(cwd)
    } catch {
      // 注入的 PROMPT_COMMAND 不做 URL 编码,非法百分号序列按原文保留
    }
    if (session.type === 'pty') cwd = normalizeMsysPath(cwd)
    if (!cwd || session.info.cwd === cwd) return
    session.info.cwd = cwd
    this.broadcast('terminal-cwd', { sessionId: session.info.id, cwd } satisfies TerminalCwdEvent)
  }

  private emitStatus(session: TerminalSession, message?: string, exitCode?: number): void {
    this.broadcast('terminal-status', {
      session: { ...session.info },
      message,
      exitCode,
    } satisfies TerminalStatusEvent)
  }

  private requireSession(sessionId: string): TerminalSession {
    const session = this.sessions.get(sessionId)
    if (!session) throw new Error('Terminal session no longer exists')
    return session
  }

  private requireSshSession(sessionId: string): SshSession {
    const session = this.requireSession(sessionId)
    if (session.type !== 'ssh') throw new Error('This operation requires an SSH session')
    return session
  }

  private async getSftp(sessionId: string): Promise<SFTPWrapper> {
    const connection = this.requireSshSession(sessionId).connection
    if (!connection.sftp) {
      connection.sftp = new Promise((resolve, reject) =>
        connection.client.sftp((error, sftp) => (error ? reject(error) : resolve(sftp))),
      )
    }
    return connection.sftp
  }

  private async uploadEntry(
    sftp: SFTPWrapper,
    sessionId: string,
    localPath: string,
    remotePath: string,
  ): Promise<void> {
    const stats = await this.host.fileSystem.stat(localPath)
    if (stats.isDirectory()) {
      await sftpMkdir(sftp, remotePath).catch(() => undefined)
      for (const name of await this.host.fileSystem.readdir(localPath)) {
        await this.uploadEntry(
          sftp,
          sessionId,
          path.join(localPath, name),
          path.posix.join(remotePath, name),
        )
      }
      return
    }
    const operationId = this.host.createId('sftp')
    await new Promise<void>((resolve, reject) => {
      sftp.fastPut(
        localPath,
        remotePath,
        {
          step: (transferred, _chunk, total) =>
            this.emitTransfer({
              sessionId,
              operationId,
              direction: 'upload',
              name: path.basename(localPath),
              transferred,
              total,
              status: 'running',
            }),
        },
        (error) => (error ? reject(error) : resolve()),
      )
    })
    this.emitTransfer({
      sessionId,
      operationId,
      direction: 'upload',
      name: path.basename(localPath),
      transferred: stats.size,
      total: stats.size,
      status: 'success',
    })
  }

  /**
   * 本机文件下载:copyFile 没有字节级回调,按文件粒度发 running/success/error 事件,
   * 让文件树状态栏在本机会话上也能消费统一的传输生命周期。
   */
  private async downloadLocalFile(
    sessionId: string,
    sourcePath: string,
    localPath: string,
    size: number,
  ): Promise<void> {
    const operationId = this.host.createId('sftp')
    const name = path.basename(sourcePath)
    this.emitTransfer({
      sessionId,
      operationId,
      direction: 'download',
      name,
      transferred: 0,
      total: size,
      status: 'running',
    })
    try {
      await this.host.fileSystem.copyFile(sourcePath, localPath)
    } catch (error) {
      this.emitTransfer({
        sessionId,
        operationId,
        direction: 'download',
        name,
        transferred: 0,
        total: size,
        status: 'error',
        error: error instanceof Error ? error.message : String(error),
      })
      throw error
    }
    this.emitTransfer({
      sessionId,
      operationId,
      direction: 'download',
      name,
      transferred: size,
      total: size,
      status: 'success',
    })
  }

  /**
   * SSH 递归下载:先 walk 出整棵树的 [path,size] 清单求得 totalBytes,整棵树共用
   * 一个 operationId;进度事件的 transferred 为「已完成文件字节和 + 当前文件已传」,
   * total 恒为 totalBytes。单文件失败发 error 事件并中断整次下载。
   */
  private async downloadEntry(
    sftp: SFTPWrapper,
    sessionId: string,
    remotePath: string,
    localPath: string,
  ): Promise<void> {
    const manifest: SftpDownloadManifest = { dirs: [], files: [] }
    await this.collectSftpManifest(sftp, remotePath, localPath, manifest)
    const totalBytes = manifest.files.reduce((sum, file) => sum + file.size, 0)
    const operationId = this.host.createId('sftp')
    const rootName = path.posix.basename(remotePath)
    this.emitTransfer({
      sessionId,
      operationId,
      direction: 'download',
      name: rootName,
      transferred: 0,
      total: totalBytes,
      status: 'running',
    })
    let completed = 0
    let currentName = rootName
    try {
      for (const dir of manifest.dirs) {
        await this.host.fileSystem.mkdir(dir, { recursive: true })
      }
      for (const file of manifest.files) {
        currentName = file.name
        await this.host.fileSystem.mkdir(path.dirname(file.local), { recursive: true })
        await new Promise<void>((resolve, reject) => {
          sftp.fastGet(
            file.remote,
            file.local,
            {
              step: (transferred, _chunk, _total) =>
                this.emitTransfer({
                  sessionId,
                  operationId,
                  direction: 'download',
                  name: file.name,
                  transferred: completed + transferred,
                  total: totalBytes,
                  status: 'running',
                }),
            },
            (error) => (error ? reject(error) : resolve()),
          )
        })
        completed += file.size
      }
    } catch (error) {
      this.emitTransfer({
        sessionId,
        operationId,
        direction: 'download',
        name: currentName,
        transferred: completed,
        total: totalBytes,
        status: 'error',
        error: error instanceof Error ? error.message : String(error),
      })
      throw error
    }
    this.emitTransfer({
      sessionId,
      operationId,
      direction: 'download',
      name: rootName,
      transferred: totalBytes,
      total: totalBytes,
      status: 'success',
    })
  }

  /** 递归收集 SSH 下载清单(含空目录),供聚合进度与逐个 fastGet 使用 */
  private async collectSftpManifest(
    sftp: SFTPWrapper,
    remotePath: string,
    localPath: string,
    manifest: SftpDownloadManifest,
  ): Promise<void> {
    const attrs = await sftpStat(sftp, remotePath)
    if (!attrs.isDirectory()) {
      manifest.files.push({
        remote: remotePath,
        local: localPath,
        size: attrs.size,
        name: path.posix.basename(remotePath),
      })
      return
    }
    manifest.dirs.push(localPath)
    for (const entry of await sftpReadDir(sftp, remotePath)) {
      await this.collectSftpManifest(
        sftp,
        path.posix.join(remotePath, entry.filename),
        path.join(localPath, entry.filename),
        manifest,
      )
    }
  }

  /** 递归收集本机目录的文件清单(含空目录),供聚合进度与逐个 copyFile 使用 */
  private async collectLocalManifest(
    sourceDir: string,
    destDir: string,
    manifest: LocalDownloadManifest,
  ): Promise<void> {
    manifest.dirs.push(destDir)
    for (const name of await this.host.fileSystem.readdir(sourceDir)) {
      const source = path.win32.join(sourceDir, name)
      const dest = path.win32.join(destDir, name)
      const stats = await this.host.fileSystem.stat(source)
      if (stats.isDirectory()) {
        await this.collectLocalManifest(source, dest, manifest)
      } else {
        manifest.files.push({ source, dest, size: stats.size, name })
      }
    }
  }

  private emitTransfer(event: SftpTransferEvent): void {
    this.broadcast('terminal-sftp-transfer', event)
  }

  private async resolveJumpProfile(
    proxyJump: string,
    fallback: SshConnectionProfile,
  ): Promise<SshConnectionProfile> {
    const profiles = await this.listSshConfigProfiles()
    const configured = profiles.find((profile) => profile.name === proxyJump)
    if (configured) return configured
    const match = /^(?:(?<user>[^@]+)@)?(?<host>\[[^\]]+\]|[^:]+)(?::(?<port>\d+))?$/.exec(
      proxyJump.trim(),
    )
    if (!match?.groups?.host) throw new Error(`Invalid ProxyJump: ${proxyJump}`)
    return {
      ...fallback,
      id: this.host.createId('proxy-jump'),
      name: proxyJump,
      host: match.groups.host.replace(/^\[|\]$/g, ''),
      port: Number(match.groups.port || 22),
      username: match.groups.user || fallback.username,
      proxyJump: '',
      forwards: [],
    }
  }

  private async loadKnownHosts(): Promise<Record<string, string>> {
    if (this.knownHosts) return this.knownHosts
    let knownHosts: Record<string, string>
    try {
      knownHosts = JSON.parse(await this.host.fileSystem.readFile(this.knownHostsPath(), 'utf8'))
    } catch {
      knownHosts = {}
    }
    this.knownHosts = knownHosts
    return knownHosts
  }

  private knownHostsPath(): string {
    return path.join(this.userDataPath, 'terminal-known-hosts.json')
  }
}

function resolvePtyLaunch(
  request: TerminalCreateRequest,
  host: TerminalServiceHost,
): {
  executable: string
  args: string[]
  title: string
} {
  if (request.kind === 'wsl') {
    const args = request.wslDistro ? ['--distribution', request.wslDistro] : []
    if (request.cwd) args.push('--cd', request.cwd)
    return { executable: 'wsl.exe', args, title: request.wslDistro || 'WSL' }
  }
  const kind: LocalShellKind = request.localShell || 'system'
  if (kind === 'powershell')
    return {
      executable: 'powershell.exe',
      // 经启动参数注入:控制台代码页切 UTF-8(防中文系统 GBK 乱码) +
      // PSReadLine/prompt 钩子,上报 OSC 133 命令/提示符/退出码标记
      args: [
        '-NoLogo',
        '-NoExit',
        ...(request.loadPowerShellProfile === true ? [] : ['-NoProfile']),
        '-Command',
        POWERSHELL_PROMPT_INTEGRATION,
      ],
      title: 'PowerShell',
    }
  if (kind === 'cmd') return { executable: 'cmd.exe', args: ['/K', 'chcp 65001>nul'], title: 'CMD' }
  if (kind === 'git-bash') {
    return { executable: resolveGitBashSync(host), args: ['--login', '-i'], title: 'Git Bash' }
  }
  const executable =
    host.environment.SHELL || (host.platform === 'darwin' ? '/bin/zsh' : '/bin/bash')
  return { executable, args: ['-l'], title: path.basename(executable) }
}

function validateSshProfile(profile: SshConnectionProfile): void {
  if (!profile.host || !profile.username) throw new Error('SSH host and username are required')
  if (!Number.isInteger(profile.port) || profile.port < 1 || profile.port > 65535) {
    throw new Error('SSH port is invalid')
  }
}

function cleanEnvironment(environment: Record<string, string | undefined>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(environment).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  )
}

/**
 * bash 系终端注入 PROMPT_COMMAND 以上报 OSC 7 cwd 与 OSC 133 命令块标记:
 * - WSL 需要经 WSLENV(冒号分隔)把变量透传进发行版;
 * - git-bash 是 MSYS bash,直接继承环境变量;
 * - powershell 在 resolvePtyLaunch 用启动参数注入 prompt 函数;cmd 无可靠机制,不注入;
 * - SSH 远端 shell 不注入(v1.4.4 起不再向远端写入启动命令,避免污染 scrollback 回放)。
 */
function ptyEnvironment(
  request: TerminalCreateRequest,
  environment: TerminalServiceHost['environment'],
): Record<string, string> {
  const env = cleanEnvironment(environment)
  if (request.kind === 'wsl') {
    env.PROMPT_COMMAND = OSC133_BASH_INTEGRATION
    env.WSLENV = env.WSLENV ? `${env.WSLENV}:PROMPT_COMMAND` : 'PROMPT_COMMAND'
  } else if (request.kind === 'local' && request.localShell === 'git-bash') {
    env.PROMPT_COMMAND = OSC133_BASH_INTEGRATION
  }
  return env
}

/** git-bash(MSYS)上报 /c/Users/... 风格路径,还原为 Windows 路径供下次启动 cwd 使用 */
function normalizeMsysPath(cwd: string): string {
  const match = /^\/([a-zA-Z])\/(.+)$/.exec(cwd)
  return match ? `${match[1].toUpperCase()}:/${match[2]}` : cwd
}

/** 三种目录通道共用同一上限，并把超出上限的情况转成显式截断状态。 */
function limitDirectoryEntries(
  entries: SftpEntry[],
): Pick<TerminalSessionDir, 'entries' | 'truncated'> {
  return {
    entries: entries.slice(0, MAX_DIR_ENTRIES),
    truncated: entries.length > MAX_DIR_ENTRIES,
  }
}

function validCwd(cwd: string | undefined, host: TerminalServiceHost): string {
  const trimmed = cwd?.trim()
  // 恢复的工作目录可能已被删除/移动,直接用作 spawn cwd 会报 error code 267,
  // 校验失败时回退到用户主目录
  if (
    trimmed &&
    host.fileSystem.existsSync(trimmed) &&
    host.fileSystem.statSync(trimmed).isDirectory()
  ) {
    return trimmed
  }
  return host.homedir()
}

function connectionCancelledError(): Error {
  const error = new Error('SSH connection cancelled')
  error.name = 'AbortError'
  return error
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw connectionCancelledError()
}

function openForwardSocket(
  client: Client,
  profile: SshConnectionProfile,
  signal: AbortSignal,
): Promise<ClientChannel> {
  throwIfAborted(signal)
  return new Promise((resolve, reject) => {
    let settled = false
    const cleanup = () => signal.removeEventListener('abort', abort)
    const abort = () => {
      if (settled) return
      settled = true
      cleanup()
      reject(connectionCancelledError())
    }
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) {
      abort()
      return
    }
    client.forwardOut('127.0.0.1', 0, profile.host, profile.port, (error, stream) => {
      if (settled) {
        stream?.close()
        return
      }
      settled = true
      cleanup()
      if (error) reject(error)
      else resolve(stream)
    })
  })
}

async function findGitBash(host: TerminalServiceHost): Promise<string | undefined> {
  for (const candidate of gitBashCandidates(host.environment)) {
    try {
      await host.fileSystem.access(candidate)
      return candidate
    } catch {
      // Continue searching.
    }
  }
  return undefined
}

function resolveGitBashSync(host: TerminalServiceHost): string {
  return (
    gitBashCandidates(host.environment).find((candidate) =>
      host.fileSystem.existsSync(candidate),
    ) || 'bash.exe'
  )
}

function gitBashCandidates(environment: TerminalServiceHost['environment']): string[] {
  const candidates = [
    environment.ProgramFiles && path.join(environment.ProgramFiles, 'Git', 'bin', 'bash.exe'),
    environment['ProgramFiles(x86)'] &&
      path.join(environment['ProgramFiles(x86)'], 'Git', 'bin', 'bash.exe'),
    environment.LOCALAPPDATA &&
      path.join(environment.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'bash.exe'),
  ]
  return candidates.filter((candidate): candidate is string => Boolean(candidate))
}

function parseSshConfig(
  source: string,
  homeDirectory: string,
  defaultUsername: string,
): SshConnectionProfile[] {
  const profiles: SshConnectionProfile[] = []
  let currentAliases: string[] = []
  let values: Record<string, string> = {}
  const flush = () => {
    for (const alias of currentAliases.filter(
      (value) => !value.includes('*') && !value.includes('?'),
    )) {
      const identity = expandHome(values.identityfile || '', homeDirectory)
      profiles.push({
        id: `ssh-config:${alias}`,
        name: alias,
        source: 'ssh-config',
        host: values.hostname || alias,
        port: Number(values.port || 22),
        username: values.user || defaultUsername,
        authMethod: identity ? 'private-key' : 'agent',
        privateKeyPath: identity,
        proxyJump: values.proxyjump || '',
        initialDirectory: '',
        forwards: [],
      })
    }
  }
  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.replace(/\s+#.*$/, '').trim()
    if (!line || line.startsWith('#')) continue
    const match = /^(\S+)\s+(.*)$/.exec(line)
    if (!match) continue
    const key = match[1].toLowerCase()
    const value = unquote(match[2].trim())
    if (key === 'host') {
      flush()
      currentAliases = value.split(/\s+/)
      values = {}
    } else if (currentAliases.length > 0 && values[key] === undefined) {
      values[key] = value
    }
  }
  flush()
  return profiles.filter(
    (profile) => Number.isInteger(profile.port) && profile.port > 0 && profile.port <= 65535,
  )
}

function unquote(value: string): string {
  return value.replace(/^(['"])(.*)\1$/, '$2')
}

function expandHome(value: string, homeDirectory: string): string {
  if (!value) return ''
  return value === '~'
    ? homeDirectory
    : value.startsWith('~/') || value.startsWith('~\\')
      ? path.join(homeDirectory, value.slice(2))
      : value
}

/** POSIX 侧的 `~` 展开:WSL/SSH 会话里换行符为 `\`,且不以盘符开头 */
function expandHomePosix(value: string): string {
  if (value === '~') return '.'
  return value.startsWith('~/') ? value.slice(2) : value
}

function hostKey(host: string, port: number): string {
  return `${host.toLowerCase()}:${port}`
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'"'"'`)}'`
}

function sftpStat(sftp: SFTPWrapper, remotePath: string): Promise<any> {
  return new Promise((resolve, reject) =>
    sftp.stat(remotePath, (error, attrs) => (error ? reject(error) : resolve(attrs))),
  )
}

function sftpReadDir(sftp: SFTPWrapper, remotePath: string): Promise<any[]> {
  return new Promise((resolve, reject) =>
    sftp.readdir(remotePath, (error, list) => (error ? reject(error) : resolve(list))),
  )
}

function sftpMkdir(sftp: SFTPWrapper, remotePath: string): Promise<void> {
  return new Promise((resolve, reject) =>
    sftp.mkdir(remotePath, (error) => (error ? reject(error) : resolve())),
  )
}

async function removeRemoteRecursive(sftp: SFTPWrapper, remotePath: string): Promise<void> {
  const attrs = await sftpStat(sftp, remotePath)
  if (!attrs.isDirectory()) {
    await new Promise<void>((resolve, reject) =>
      sftp.unlink(remotePath, (error) => (error ? reject(error) : resolve())),
    )
    return
  }
  for (const entry of await sftpReadDir(sftp, remotePath)) {
    await removeRemoteRecursive(sftp, path.posix.join(remotePath, entry.filename))
  }
  await new Promise<void>((resolve, reject) =>
    sftp.rmdir(remotePath, (error) => (error ? reject(error) : resolve())),
  )
}
