import fs from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'

const ELF_MACHINE_AARCH64 = 183
const ELF_PROGRAM_INTERPRETER = 3
const HOST_REQUIRED_FILES = [
  'install.sh',
  'e-wagon/e_wagon_standalone',
  'e-wagon/start.sh',
  'e-wagon/config/mini-rk3566/basic_config.yaml',
]
const LIDAR_REQUIRED_FILES = [
  'follow_standalone',
  'run-rk3566.sh',
  'resource-monitor.sh',
  'laser_basic.yaml',
  'laser_processing.yaml',
  'e-wagon-lidar.service',
  'e-wagon-lidar.logrotate',
  'DIST_INFO',
]

function tarText(data: Buffer): string {
  return data.toString('utf8').replace(/\0.*$/s, '')
}

function parseTar(data: Buffer, packageName: string): Map<string, Buffer> {
  const entries = new Map<string, Buffer>()
  let offset = 0
  while (offset + 512 <= data.length) {
    const header = data.subarray(offset, offset + 512)
    if (header.every((value) => value === 0)) break
    const name = tarText(header.subarray(0, 100))
    const prefix = tarText(header.subarray(345, 500))
    const size = Number.parseInt(tarText(header.subarray(124, 136)).trim() || '0', 8)
    if (!name || !Number.isFinite(size) || size < 0) {
      throw new Error(`功能包 tar 格式无效：${packageName}`)
    }
    const contentStart = offset + 512
    const contentEnd = contentStart + size
    if (contentEnd > data.length) throw new Error(`功能包 tar 内容不完整：${packageName}`)
    const entryName = `${prefix ? `${prefix}/` : ''}${name}`.replace(/^\.\//, '')
    entries.set(entryName, data.subarray(contentStart, contentEnd))
    offset = contentStart + Math.ceil(size / 512) * 512
  }
  return entries
}

async function readPackageEntries(localPath: string): Promise<Map<string, Buffer>> {
  const packageName = path.basename(localPath)
  try {
    const compressed = await fs.promises.readFile(localPath)
    return parseTar(gunzipSync(compressed), packageName)
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('功能包')) throw error
    throw new Error(
      `无法读取功能包 ${packageName}：${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

function requiredEntry(entries: Map<string, Buffer>, name: string, packageName: string): Buffer {
  const entry = entries.get(name)
  if (!entry) throw new Error(`功能包 ${packageName} 缺少文件：${name}`)
  return entry
}

function inspectAarch64Elf(data: Buffer, binaryName: string): { staticallyLinked: boolean } {
  if (
    data.length < 64 ||
    data[0] !== 0x7f ||
    data[1] !== 0x45 ||
    data[2] !== 0x4c ||
    data[3] !== 0x46 ||
    data[4] !== 2 ||
    data[5] !== 1
  ) {
    throw new Error(`${binaryName} 不是有效的 64 位小端 ELF 产物`)
  }
  if (data.readUInt16LE(18) !== ELF_MACHINE_AARCH64) {
    throw new Error(`${binaryName} 不是 ARM aarch64 产物，拒绝部署`)
  }
  const programOffset = Number(data.readBigUInt64LE(32))
  const programEntrySize = data.readUInt16LE(54)
  const programCount = data.readUInt16LE(56)
  if (!Number.isSafeInteger(programOffset) || programEntrySize < 56) {
    throw new Error(`${binaryName} 的 ELF 程序头无效`)
  }
  let staticallyLinked = true
  for (let index = 0; index < programCount; index++) {
    const offset = programOffset + index * programEntrySize
    if (offset + programEntrySize > data.length) {
      throw new Error(`${binaryName} 的 ELF 程序头不完整`)
    }
    if (data.readUInt32LE(offset) === ELF_PROGRAM_INTERPRETER) staticallyLinked = false
  }
  return { staticallyLinked }
}

export async function validateCameraHostPackage(localPath: string): Promise<void> {
  const packageName = path.basename(localPath)
  const entries = await readPackageEntries(localPath)
  for (const name of HOST_REQUIRED_FILES) requiredEntry(entries, name, packageName)
  const binary = requiredEntry(entries, 'e-wagon/e_wagon_standalone', packageName)
  const elf = inspectAarch64Elf(binary, 'e_wagon_standalone')
  if (!elf.staticallyLinked) {
    throw new Error('e_wagon_standalone 不是静态链接产物，拒绝部署到相机板')
  }
}

export async function validateCameraLidarPackage(localPath: string): Promise<void> {
  const packageName = path.basename(localPath)
  const entries = await readPackageEntries(localPath)
  for (const name of LIDAR_REQUIRED_FILES) {
    requiredEntry(entries, `e-wagon-lidar/${name}`, packageName)
  }
  inspectAarch64Elf(
    requiredEntry(entries, 'e-wagon-lidar/follow_standalone', packageName),
    'follow_standalone',
  )
}
