import { StringDecoder } from 'node:string_decoder'
import { Client, type ClientChannel, type SFTPWrapper } from 'ssh2'
import type { CameraPackageDeployment } from '../../../src/core/camera/CameraPackageSelection'
import { quoteShellArg } from '../../../src/core/terminal/ShellQuote'
import { validateCameraHostPackage, validateCameraLidarPackage } from './CameraPackageArchive'

export interface CameraPackageDeploymentRequest {
  host: string
  port: number
  username: string
  password: string
}

const HOST_SERVICE = `[Unit]
Description=E-Wagon Control Service (camera board mini-rk3566)
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/e-wagon
Environment=E_WAGON_BASIC_CONFIG_PATH=/opt/e-wagon/config/basic_config.yaml
ExecStart=/opt/e-wagon/e_wagon_standalone -l
Restart=on-failure
RestartSec=3
TimeoutStopSec=5
ExecStartPost=-/bin/sh -c "sleep 2; systemctl try-restart --no-block myscript.service"
ExecStopPost=-/bin/systemctl try-restart --no-block myscript.service
User=root

[Install]
WantedBy=multi-user.target
`

const MYSCRIPT_DROPIN = `[Unit]
After=e-wagon.service

[Service]
ExecStartPre=/bin/sleep 2
`

function fileName(localPath: string): string {
  return localPath.split(/[\\/]/).pop() ?? ''
}

function quote(value: string): string {
  return quoteShellArg(value, 'posix')
}

function connectionError(error: Error): Error {
  if (/all configured authentication methods failed|authentication failed/i.test(error.message)) {
    return new Error('相机 SSH 认证失败，请检查连接设置中的用户名、密码及设备 SSH 配置')
  }
  return new Error(`相机 SSH 连接失败：${error.message}`)
}

export class CameraPackageDeployer {
  private client: Client | undefined
  private sftp: SFTPWrapper | undefined
  private stream: ClientChannel | undefined
  private remoteDirectory = ''
  private running = false
  private connected = false
  private stopping = false

  public constructor(private readonly createClient: () => Client = () => new Client()) {}

  public async run(
    request: CameraPackageDeploymentRequest,
    packages: CameraPackageDeployment,
    onOutput: (text: string) => void,
  ): Promise<void> {
    if (this.running) throw new Error('已有部署正在执行，请先停止')
    if (!packages.hostPath && !packages.lidarPath) throw new Error('未选择可部署的功能包')
    this.running = true
    this.stopping = false
    this.connected = false
    this.remoteDirectory = `/tmp/navtools_deploy_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
    const client = this.createClient()
    this.client = client

    try {
      onOutput('[预检] 在本机检查功能包，无需 WSL。\n')
      if (packages.hostPath) {
        onOutput('[预检] 检查 host 的 aarch64 静态链接产物…\n')
        await validateCameraHostPackage(packages.hostPath)
      }
      if (packages.lidarPath) {
        onOutput('[预检] 检查 lidar 的 aarch64 产物及安装文件…\n')
        await validateCameraLidarPackage(packages.lidarPath)
      }
      if (this.stopping) return

      await this.connect(client, request, onOutput)
      await this.exec(`mkdir -p -m 700 ${quote(this.remoteDirectory)}`, onOutput)
      this.sftp = await this.openSftp(client)

      if (packages.hostPath && !this.stopping) await this.deployHost(packages.hostPath, onOutput)
      if (packages.lidarPath && !this.stopping) await this.deployLidar(packages.lidarPath, onOutput)
    } catch (error) {
      if (!this.stopping) throw error
    } finally {
      if (this.connected && !this.stopping) {
        try {
          await this.exec(`rm -rf -- ${quote(this.remoteDirectory)}`, () => undefined)
        } catch (error) {
          onOutput(
            `[警告] 远端临时目录清理失败：${error instanceof Error ? error.message : String(error)}\n`,
          )
        }
      }
      this.sftp = undefined
      this.stream = undefined
      this.connected = false
      this.client = undefined
      this.running = false
      client.end()
    }
  }

  public stop(): void {
    if (!this.running) return
    this.stopping = true
    this.stream?.close()
    this.client?.end()
  }

  private connect(
    client: Client,
    request: CameraPackageDeploymentRequest,
    onOutput: (text: string) => void,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const ready = () => {
        this.connected = true
        cleanup()
        resolve()
      }
      const failed = (error: Error) => {
        cleanup()
        reject(connectionError(error))
      }
      const closed = () => {
        cleanup()
        reject(new Error('相机 SSH 连接在认证完成前关闭，请检查设备和登录配置'))
      }
      const cleanup = () => {
        client.off('ready', ready)
        client.off('error', failed)
        client.off('close', closed)
      }
      client.on('error', (error: Error) => {
        if (this.connected && !this.stopping) onOutput(`[error] SSH 连接异常：${error.message}\n`)
      })
      client.on('close', () => {
        this.connected = false
      })
      client.once('ready', ready)
      client.once('error', failed)
      client.once('close', closed)
      client.connect({
        host: request.host,
        port: request.port,
        username: request.username,
        password: request.password,
        readyTimeout: 10_000,
        keepaliveInterval: 5_000,
        keepaliveCountMax: 3,
      })
    })
  }

  private openSftp(client: Client): Promise<SFTPWrapper> {
    return new Promise((resolve, reject) => {
      client.sftp((error, sftp) => {
        if (error) reject(new Error(`SFTP 不可用：${error.message}`))
        else resolve(sftp)
      })
    })
  }

  private exec(command: string, onOutput: (text: string) => void): Promise<void> {
    const client = this.client!
    return new Promise((resolve, reject) => {
      client.exec(command, (error, stream) => {
        if (error) {
          reject(new Error(`执行远端命令失败：${error.message}`))
          return
        }
        this.stream = stream
        const stdout = new StringDecoder('utf8')
        const stderr = new StringDecoder('utf8')
        let exitCode: number | undefined
        const emit = (text: string) => {
          if (text) onOutput(text)
        }
        stream.on('data', (chunk: Buffer) => emit(stdout.write(chunk)))
        stream.stderr?.on('data', (chunk: Buffer) => emit(stderr.write(chunk)))
        stream.on('error', (streamError: Error) => {
          reject(new Error(`远端命令通道异常：${streamError.message}`))
        })
        stream.on('exit', (code: number | undefined) => {
          exitCode = code
        })
        stream.on('close', (code: number | undefined) => {
          if (this.stream === stream) this.stream = undefined
          emit(stdout.end())
          emit(stderr.end())
          if (this.stopping) {
            resolve()
            return
          }
          const result = exitCode ?? code
          if (result === 0) resolve()
          else reject(new Error(`远端命令退出码 ${result ?? '未知'}`))
        })
      })
    })
  }

  private upload(localPath: string, remotePath: string): Promise<void> {
    const sftp = this.sftp!
    return new Promise((resolve, reject) => {
      sftp.fastPut(localPath, remotePath, (error) => {
        if (error) reject(new Error(`功能包上传失败：${error.message}`))
        else resolve()
      })
    })
  }

  private writeRemote(remotePath: string, content: string): Promise<void> {
    const sftp = this.sftp!
    return new Promise((resolve, reject) => {
      sftp.writeFile(remotePath, content, { mode: 0o644 }, (error) => {
        if (error) reject(new Error(`远端配置写入失败：${error.message}`))
        else resolve()
      })
    })
  }

  private async deployHost(localPath: string, onOutput: (text: string) => void): Promise<void> {
    const packageName = fileName(localPath)
    const remotePackage = `${this.remoteDirectory}/${packageName}`
    onOutput(`[host 1/6] 上传 ${packageName}…\n`)
    await this.upload(localPath, remotePackage)
    if (this.stopping) return

    onOutput('[host 2/6] 解压并运行包内 install.sh…\n')
    await this.exec(
      `set -e\ncd ${quote(this.remoteDirectory)}\ntar -xzmf ${quote(packageName)}\n./install.sh`,
      onOutput,
    )
    if (this.stopping) return

    onOutput('[host 3/6] 应用 mini-rk3566 basic_config…\n')
    await this.exec(
      'set -e\ncp /opt/e-wagon/config/mini-rk3566/basic_config.yaml /opt/e-wagon/config/basic_config.yaml\nrm -f /opt/e-wagon/config/device_config.yaml',
      onOutput,
    )

    onOutput('[host 4/6] 写入 e-wagon.service…\n')
    await this.writeRemote('/etc/systemd/system/e-wagon.service', HOST_SERVICE)

    onOutput('[host 5/6] 写入 myscript 启动顺序配置…\n')
    await this.exec('mkdir -p /etc/systemd/system/myscript.service.d', onOutput)
    await this.writeRemote(
      '/etc/systemd/system/myscript.service.d/50-e-wagon-order.conf',
      MYSCRIPT_DROPIN,
    )
    if (this.stopping) return

    onOutput('[host 6/6] 按序重启并验证服务…\n')
    await this.exec(
      `set -e
systemctl daemon-reload
systemctl enable e-wagon.service >/dev/null 2>&1
systemctl stop myscript.service
systemctl restart e-wagon.service
sleep 3
systemctl start myscript.service
sleep 6
echo "--- verification ---"
systemctl is-active e-wagon.service
systemctl is-active myscript.service
pgrep appMain >/dev/null && echo "appMain: running" || echo "appMain: NOT RUNNING"
ls -l /dev/ttyS6
systemctl is-enabled e-wagon.service`,
      onOutput,
    )
  }

  private async deployLidar(localPath: string, onOutput: (text: string) => void): Promise<void> {
    const packageName = fileName(localPath)
    const remotePackage = `${this.remoteDirectory}/${packageName}`
    const extracted = `${this.remoteDirectory}/e-wagon-lidar`
    const board = '/opt/e-wagon-lidar'
    onOutput(`[lidar 1/5] 上传 ${packageName}…\n`)
    await this.upload(localPath, remotePackage)
    if (this.stopping) return

    onOutput('[lidar 2/5] 安装文件并保留板上已有 YAML…\n')
    await this.exec(
      `set -e
tar -xzf ${quote(remotePackage)} -C ${quote(this.remoteDirectory)}
mkdir -p ${board}/log
install -m 755 ${quote(`${extracted}/follow_standalone`)} ${board}/follow_standalone
install -m 755 ${quote(`${extracted}/run-rk3566.sh`)} ${board}/run-rk3566.sh
install -m 755 ${quote(`${extracted}/resource-monitor.sh`)} ${board}/resource-monitor.sh
install -m 644 ${quote(`${extracted}/DIST_INFO`)} ${board}/DIST_INFO
for cfg in laser_basic.yaml laser_processing.yaml; do
  if [ -f "${board}/$cfg" ]; then
    echo "[cfg] 保留板上 $cfg"
  else
    install -m 644 "${extracted}/$cfg" "${board}/$cfg"
    echo "[cfg] 安装 $cfg"
  fi
done`,
      onOutput,
    )
    if (this.stopping) return

    onOutput('[lidar 3/5] 安装 systemd unit 与 logrotate…\n')
    await this.exec(
      `set -e
install -m 644 ${quote(`${extracted}/e-wagon-lidar.service`)} /etc/systemd/system/e-wagon-lidar.service
install -m 644 ${quote(`${extracted}/e-wagon-lidar.logrotate`)} /etc/logrotate.d/e-wagon-lidar
systemctl daemon-reload`,
      onOutput,
    )

    onOutput('[lidar 4/5] 执行二进制自检并恢复原服务状态…\n')
    await this.exec(
      `set -e
WAS_ACTIVE=$(systemctl is-active e-wagon-lidar 2>/dev/null || true)
systemctl stop e-wagon-lidar 2>/dev/null || true
${board}/follow_standalone --command-selftest
if [ "$WAS_ACTIVE" = "active" ]; then
  systemctl start e-wagon-lidar
  echo "[restart] 服务原先 active，已重启回 active"
else
  echo "[restart] 服务原先 $WAS_ACTIVE，保持 inactive"
fi`,
      onOutput,
    )
    if (this.stopping) return

    onOutput('[lidar 5/5] 验证安装…\n')
    await this.exec(
      `set -e
systemctl is-active e-wagon-lidar 2>&1 || true
systemctl is-enabled e-wagon-lidar 2>&1 || true
ls -la ${board} | head -12
file ${board}/follow_standalone | cut -d: -f2`,
      onOutput,
    )
  }
}
