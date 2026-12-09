import fs from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import {
  validateCameraHostPackage,
  validateCameraLidarPackage,
} from '../../electron/main/services/CameraPackageArchive'

const tempDirectories: string[] = []

function elf(options: { aarch64?: boolean; interpreter?: boolean } = {}): Buffer {
  const data = Buffer.alloc(options.interpreter ? 120 : 64)
  data.set([0x7f, 0x45, 0x4c, 0x46, 2, 1], 0)
  data.writeUInt16LE(options.aarch64 === false ? 62 : 183, 18)
  data.writeBigUInt64LE(64n, 32)
  data.writeUInt16LE(56, 54)
  data.writeUInt16LE(options.interpreter ? 1 : 0, 56)
  if (options.interpreter) data.writeUInt32LE(3, 64)
  return data
}

function tar(entries: Record<string, Buffer | string>): Buffer {
  const parts: Buffer[] = []
  for (const [name, value] of Object.entries(entries)) {
    const content = Buffer.isBuffer(value) ? value : Buffer.from(value)
    const header = Buffer.alloc(512)
    header.write(name, 0, 100)
    header.write(`${content.length.toString(8).padStart(11, '0')}\0`, 124, 12)
    const padding = Buffer.alloc(Math.ceil(content.length / 512) * 512 - content.length)
    parts.push(header, content, padding)
  }
  parts.push(Buffer.alloc(1024))
  return Buffer.concat(parts)
}

async function packageFile(entries: Record<string, Buffer | string>): Promise<string> {
  const directory = await fs.promises.mkdtemp(path.join(tmpdir(), 'navtools-package-archive-'))
  tempDirectories.push(directory)
  const localPath = path.join(directory, 'package.tar.gz')
  await fs.promises.writeFile(localPath, gzipSync(tar(entries)))
  return localPath
}

function hostEntries(binary = elf()): Record<string, Buffer | string> {
  return {
    'install.sh': '#!/bin/sh\n',
    'e-wagon/e_wagon_standalone': binary,
    'e-wagon/start.sh': '#!/bin/sh\n',
    'e-wagon/config/mini-rk3566/basic_config.yaml': 'host_board: mini-rk3566\n',
  }
}

function lidarEntries(binary = elf({ interpreter: true })): Record<string, Buffer | string> {
  return Object.fromEntries(
    [
      'follow_standalone',
      'run-rk3566.sh',
      'resource-monitor.sh',
      'laser_basic.yaml',
      'laser_processing.yaml',
      'e-wagon-lidar.service',
      'e-wagon-lidar.logrotate',
      'DIST_INFO',
    ].map((name) => [`e-wagon-lidar/${name}`, name === 'follow_standalone' ? binary : name]),
  )
}

afterEach(async () => {
  await Promise.all(
    tempDirectories
      .splice(0)
      .map((directory) => fs.promises.rm(directory, { recursive: true, force: true })),
  )
})

describe('相机功能包本机预检', () => {
  it('接受 aarch64 静态链接 host 包', async () => {
    await expect(
      validateCameraHostPackage(await packageFile(hostEntries())),
    ).resolves.toBeUndefined()
  })

  it('拒绝带动态解释器的 host 产物', async () => {
    const localPath = await packageFile(hostEntries(elf({ interpreter: true })))
    await expect(validateCameraHostPackage(localPath)).rejects.toThrow('不是静态链接产物')
  })

  it('拒绝非 aarch64 的 host 产物', async () => {
    const localPath = await packageFile(hostEntries(elf({ aarch64: false })))
    await expect(validateCameraHostPackage(localPath)).rejects.toThrow('不是 ARM aarch64 产物')
  })

  it('接受动态链接的 aarch64 lidar 产物，保持原有只检查架构的语义', async () => {
    await expect(
      validateCameraLidarPackage(await packageFile(lidarEntries())),
    ).resolves.toBeUndefined()
  })

  it('lidar 缺少安装文件时在上传前拒绝', async () => {
    const entries = lidarEntries()
    delete entries['e-wagon-lidar/laser_basic.yaml']
    await expect(validateCameraLidarPackage(await packageFile(entries))).rejects.toThrow(
      '缺少文件：e-wagon-lidar/laser_basic.yaml',
    )
  })

  it('损坏的压缩包给出可读错误', async () => {
    const directory = await fs.promises.mkdtemp(path.join(tmpdir(), 'navtools-package-archive-'))
    tempDirectories.push(directory)
    const localPath = path.join(directory, 'broken.tar.gz')
    await fs.promises.writeFile(localPath, 'not a gzip package')
    await expect(validateCameraHostPackage(localPath)).rejects.toThrow('无法读取功能包')
  })
})
