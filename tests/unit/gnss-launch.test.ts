import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseGnssLaunch } from '../../electron/main/gnssLaunch'
import { mbExample, mbRow } from '../fixtures/moving-base'

describe('GNSS desktop launch', () => {
  let dir: string
  let track: string
  let reference: string

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'nav-tools-gnss-'))
    track = path.join(dir, '路线 1=A.NMEA')
    reference = path.join(dir, '参考.pos')
    writeFileSync(track, 'NMEA')
    writeFileSync(reference, 'POS')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('leaves normal startup and existing shortcuts alone', () => {
    expect(parseGnssLaunch(['nav-tools', '--open-component=terminal'])).toBeUndefined()
  })

  it('routes MB CSV through the GNSS position parser without claiming arbitrary CSV', () => {
    const mb = path.join(dir, 'turn.MB.CSV')
    writeFileSync(mb, mbExample)
    expect(parseGnssLaunch(['--gnss-track=' + mb])?.track.format).toBe('rtklib-pos')
    const csv = path.join(dir, 'dual.csv')
    writeFileSync(csv, mbRow({}, ',', 27))
    expect(parseGnssLaunch(['--gnss-track=' + csv])?.track.format).toBe('rtklib-pos')
    writeFileSync(csv, 't,a,b,c,d,e,f\n1,2,3,4,5,6,7')
    expect(() => parseGnssLaunch(['--gnss-track=' + csv])).toThrow('Moving Base')
  })

  it('preserves complete paths and accepts either flag order', () => {
    expect(
      parseGnssLaunch(['--gnss-reference=' + reference, '--gnss-track=' + track]),
    ).toMatchObject({
      track: { path: track, format: 'nmea', role: 'solution', sizeBytes: 4 },
      references: [reference],
      hideReferences: false,
    })
    const single = parseGnssLaunch(['--gnss-track=' + reference])
    expect(single?.track.format).toBe('rtklib-pos')
    expect(single?.references).toEqual([])
  })

  it('can load references without showing any of them', () => {
    expect(
      parseGnssLaunch([
        '--gnss-track=' + track,
        '--gnss-hide-references',
        '--gnss-reference=' + reference,
      ]),
    ).toMatchObject({ references: [reference], hideReferences: true })
  })

  it('keeps up to four references in argument order', () => {
    const references = Array.from({ length: 5 }, (_, index) =>
      path.join(dir, `参考 ${index}.pos`),
    )
    for (const file of references) writeFileSync(file, 'POS')
    const launch = parseGnssLaunch([
      '--gnss-track=' + track,
      ...references.slice(0, 4).map((file) => '--gnss-reference=' + file),
    ])
    expect(launch?.references).toEqual(references.slice(0, 4))
    expect(() =>
      parseGnssLaunch([
        '--gnss-track=' + track,
        ...references.map((file) => '--gnss-reference=' + file),
      ]),
    ).toThrow('最多 4 条参考轨迹')
  })

  it('rejects incomplete, ambiguous and unreadable requests', () => {
    const arg = '--gnss-track=' + track
    const ref = '--gnss-reference=' + reference
    const empty = path.join(dir, 'empty.pos')
    writeFileSync(empty, '')
    for (const args of [
      [ref],
      [arg, arg],
      [arg, ref, ref],
      ['--gnss-track=relative.pos'],
      ['--gnss-track=' + empty],
      ['--gnss-track=' + track + '.txt'],
      [arg, '--gnss-reference=' + path.join(dir, 'missing.pos')],
    ]) {
      expect(() => parseGnssLaunch(args)).toThrow()
    }
  })
})
