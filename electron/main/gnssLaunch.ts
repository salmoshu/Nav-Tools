import { closeSync, openSync, readSync, statSync } from 'node:fs'
import path from 'node:path'
import {
  MAX_GNSS_REFERENCE_TRACKS,
  type GnssLaunch,
} from '../../src/core/handoff/AppHandoff'
import { MovingBaseParser } from '../../src/core/gnsslib/MovingBase'

// StarRTK also writes a legacy .csv file. Only accept CSV when we can
// positively identify an MB row, including for a command-line reference.
function isMovingBaseCsv(file: string, size: number): boolean {
  const fd = openSync(file, 'r')
  try {
    const buffer = Buffer.alloc(Math.min(size, 64 * 1024))
    const bytes = readSync(fd, buffer)
    const rows = buffer.toString('utf8', 0, bytes).split(/\r?\n/)
    if (bytes < size) rows.pop()
    const parser = new MovingBaseParser()
    return rows.some((row) => !!parser.parse(row.trim()))
  } finally {
    closeSync(fd)
  }
}

function trackFile(file: string) {
  if (!path.isAbsolute(file) || !/\.(pos|csv|nmea)$/i.test(file)) {
    throw new Error('请使用 POS、MB CSV 或 NMEA 文件的绝对路径')
  }
  const stat = statSync(file)
  if (!stat.isFile() || !stat.size) throw new Error(`轨迹文件为空或不可读取 ${file}`)
  if (/\.csv$/i.test(file) && !isMovingBaseCsv(file, stat.size)) {
    throw new Error(`CSV 中未找到 Moving Base 历元 ${file}`)
  }
  return stat
}

/** Keep paths intact, including spaces, non-ASCII characters and '='. */
export function parseGnssLaunch(argv: string[]): GnssLaunch | undefined {
  const tracks = argv.filter((arg) => arg.startsWith('--gnss-track='))
  const references = argv
    .filter((arg) => arg.startsWith('--gnss-reference='))
    .map((arg) => arg.slice('--gnss-reference='.length))
  if (!tracks.length && !references.length) return undefined
  if (tracks.length !== 1 || references.length > MAX_GNSS_REFERENCE_TRACKS) {
    throw new Error(`请指定一条主轨迹和最多 ${MAX_GNSS_REFERENCE_TRACKS} 条参考轨迹`)
  }
  if (new Set(references).size !== references.length) {
    throw new Error('参考轨迹路径不能重复')
  }
  const file = tracks[0].slice('--gnss-track='.length)
  const stat = trackFile(file)
  for (const reference of references) trackFile(reference)
  return {
    track: {
      path: file,
      role: 'solution',
      format: path.extname(file).toLowerCase() === '.nmea' ? 'nmea' : 'rtklib-pos',
      sizeBytes: stat.size,
      modifiedAt: stat.mtime.toISOString(),
    },
    references,
    hideReferences: argv.includes('--gnss-hide-references'),
  }
}
