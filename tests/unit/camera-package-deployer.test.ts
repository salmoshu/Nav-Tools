import { EventEmitter } from 'node:events'
import type { Client, ClientChannel, SFTPWrapper } from 'ssh2'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CameraPackageDeployer } from '../../electron/main/services/CameraPackageDeployer'

const archive = vi.hoisted(() => ({
  host: vi.fn(),
  lidar: vi.fn(),
}))

vi.mock('../../electron/main/services/CameraPackageArchive', () => ({
  validateCameraHostPackage: archive.host,
  validateCameraLidarPackage: archive.lidar,
}))

const HOST_PATH = String.raw`C:\firmware\e-wagon-0.5.4-aarch64-20261031_0020.tar.gz`
const LIDAR_PATH = String.raw`C:\firmware\e-wagon-lidar-1.3.3-aarch64-20261031_0020.tar.gz`
const REQUEST = {
  host: '192.168.3.14',
  port: 22,
  username: 'root',
  password: 'secret',
}

class FakeSsh {
  public readonly client: Client
  public readonly commands: string[] = []
  public readonly uploads: Array<{ localPath: string; remotePath: string }> = []
  public readonly writes: Array<{ remotePath: string; content: string }> = []
  public readonly connect = vi.fn()
  public readonly end = vi.fn()
  public readonly firstExecution: Promise<void>
  private announceFirstExecution: () => void = () => undefined

  public constructor(
    private readonly options: {
      holdExecution?: boolean
      failIncludes?: string
      authError?: boolean
    } = {},
  ) {
    this.firstExecution = new Promise((resolve) => {
      this.announceFirstExecution = resolve
    })
    const client = new EventEmitter()
    Object.assign(client, {
      connect: this.connect.mockImplementation(() => {
        queueMicrotask(() => {
          if (this.options.authError) {
            client.emit('error', new Error('All configured authentication methods failed'))
          } else {
            client.emit('ready')
          }
        })
        return client
      }),
      end: this.end,
      sftp: (callback: (error: Error | undefined, sftp: SFTPWrapper) => void) => {
        callback(undefined, {
          fastPut: (localPath: string, remotePath: string, done: (error?: Error) => void) => {
            this.uploads.push({ localPath, remotePath })
            queueMicrotask(() => done())
          },
          writeFile: (
            remotePath: string,
            content: string,
            _options: unknown,
            done: (error?: Error) => void,
          ) => {
            this.writes.push({ remotePath, content })
            queueMicrotask(() => done())
          },
        } as unknown as SFTPWrapper)
      },
      exec: (command: string, callback: (error: Error | null, channel: ClientChannel) => void) => {
        this.commands.push(command)
        this.announceFirstExecution()
        const stream = Object.assign(new EventEmitter(), {
          stderr: new EventEmitter(),
          close: vi.fn(() => stream.emit('close', 0)),
        }) as unknown as ClientChannel
        callback(null, stream)
        if (!this.options.holdExecution) {
          queueMicrotask(() => {
            if (command.includes('./install.sh')) {
              stream.emit('data', Buffer.from('host install complete\n'))
            }
            const code =
              this.options.failIncludes && command.includes(this.options.failIncludes) ? 1 : 0
            stream.emit('exit', code)
            stream.emit('close', code)
          })
        }
        return client
      },
    })
    this.client = client as unknown as Client
  }
}

beforeEach(() => {
  archive.host.mockReset().mockResolvedValue(undefined)
  archive.lidar.mockReset().mockResolvedValue(undefined)
})

describe('CameraPackageDeployer（无 WSL）', () => {
  it('host 单包经 SFTP 上传并执行完整相机服务配置，不调用 lidar', async () => {
    const ssh = new FakeSsh()
    const deployer = new CameraPackageDeployer(() => ssh.client)
    const output: string[] = []

    await deployer.run(REQUEST, { hostPath: HOST_PATH }, (text) => output.push(text))

    expect(archive.host).toHaveBeenCalledWith(HOST_PATH)
    expect(archive.lidar).not.toHaveBeenCalled()
    expect(ssh.connect).toHaveBeenCalledOnce()
    expect(ssh.connect).toHaveBeenCalledWith(
      expect.objectContaining({ host: REQUEST.host, username: 'root', password: 'secret' }),
    )
    expect(ssh.uploads).toHaveLength(1)
    expect(ssh.uploads[0]).toMatchObject({ localPath: HOST_PATH })
    expect(ssh.commands.some((command) => command.includes('./install.sh'))).toBe(true)
    expect(
      ssh.commands.some((command) => command.includes('systemctl restart e-wagon.service')),
    ).toBe(true)
    expect(ssh.commands.some((command) => command.includes('follow_standalone'))).toBe(false)
    expect(ssh.writes.map((write) => write.remotePath)).toEqual([
      '/etc/systemd/system/e-wagon.service',
      '/etc/systemd/system/myscript.service.d/50-e-wagon-order.conf',
    ])
    expect(ssh.commands.at(-1)).toContain('rm -rf --')
    expect(output.join('')).toContain('无需 WSL')
    expect(ssh.end).toHaveBeenCalledOnce()
  })

  it('lidar 单包保留 YAML 并执行自检，不修改 host 服务', async () => {
    const ssh = new FakeSsh()
    const deployer = new CameraPackageDeployer(() => ssh.client)

    await deployer.run(REQUEST, { lidarPath: LIDAR_PATH }, () => undefined)

    expect(archive.lidar).toHaveBeenCalledWith(LIDAR_PATH)
    expect(archive.host).not.toHaveBeenCalled()
    expect(ssh.uploads).toHaveLength(1)
    expect(ssh.commands.some((command) => command.includes('./install.sh'))).toBe(false)
    expect(
      ssh.commands.some((command) => command.includes('follow_standalone --command-selftest')),
    ).toBe(true)
    expect(
      ssh.commands.some((command) => command.includes('if [ -f "/opt/e-wagon-lidar/$cfg" ]')),
    ).toBe(true)
    expect(
      ssh.commands.some((command) =>
        command.includes('WAS_ACTIVE=$(systemctl is-active e-wagon-lidar'),
      ),
    ).toBe(true)
    expect(ssh.writes).toHaveLength(0)
  })

  it('双包只建立一个 SSH 连接并保持 host 先于 lidar', async () => {
    const ssh = new FakeSsh()
    const deployer = new CameraPackageDeployer(() => ssh.client)

    await deployer.run(REQUEST, { hostPath: HOST_PATH, lidarPath: LIDAR_PATH }, () => undefined)

    expect(ssh.connect).toHaveBeenCalledOnce()
    expect(ssh.uploads.map((upload) => upload.localPath)).toEqual([HOST_PATH, LIDAR_PATH])
    const hostIndex = ssh.commands.findIndex((command) => command.includes('./install.sh'))
    const lidarIndex = ssh.commands.findIndex((command) =>
      command.includes('follow_standalone --command-selftest'),
    )
    expect(hostIndex).toBeGreaterThanOrEqual(0)
    expect(lidarIndex).toBeGreaterThan(hostIndex)
  })

  it('本机预检失败时不连接设备', async () => {
    archive.host.mockRejectedValueOnce(new Error('不是静态链接产物'))
    const ssh = new FakeSsh()
    const deployer = new CameraPackageDeployer(() => ssh.client)

    await expect(deployer.run(REQUEST, { hostPath: HOST_PATH }, () => undefined)).rejects.toThrow(
      '不是静态链接产物',
    )
    expect(ssh.connect).not.toHaveBeenCalled()
    expect(ssh.uploads).toHaveLength(0)
    expect(ssh.end).toHaveBeenCalledOnce()
  })

  it('密码认证失败时给出凭据提示且不开始上传', async () => {
    const ssh = new FakeSsh({ authError: true })
    const deployer = new CameraPackageDeployer(() => ssh.client)

    await expect(deployer.run(REQUEST, { hostPath: HOST_PATH }, () => undefined)).rejects.toThrow(
      '相机 SSH 认证失败，请检查连接设置中的用户名、密码及设备 SSH 配置',
    )
    expect(ssh.uploads).toHaveLength(0)
    expect(ssh.end).toHaveBeenCalledOnce()
  })

  it('远端安装失败后返回退出码并清理临时目录', async () => {
    const ssh = new FakeSsh({ failIncludes: './install.sh' })
    const deployer = new CameraPackageDeployer(() => ssh.client)

    await expect(deployer.run(REQUEST, { hostPath: HOST_PATH }, () => undefined)).rejects.toThrow(
      '远端命令退出码 1',
    )
    expect(ssh.commands.at(-1)).toContain('rm -rf --')
    expect(ssh.end).toHaveBeenCalledOnce()
  })

  it('停止时关闭 SSH，拒绝并发执行', async () => {
    const ssh = new FakeSsh({ holdExecution: true })
    const deployer = new CameraPackageDeployer(() => ssh.client)
    const running = deployer.run(REQUEST, { hostPath: HOST_PATH }, () => undefined)
    await ssh.firstExecution

    await expect(deployer.run(REQUEST, { hostPath: HOST_PATH }, () => undefined)).rejects.toThrow(
      '已有部署正在执行',
    )
    deployer.stop()
    await running

    expect(ssh.end).toHaveBeenCalled()
    expect(ssh.uploads).toHaveLength(0)
  })
})
