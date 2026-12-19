import { describe, expect, it } from 'vitest'
import { detectGnssTextParser } from '@/core/data/GnssTextFormat'
import { parseTrackFile } from '@/core/gnss/DualTrack'
import { RtkSolutionParser } from '@/core/gnsslib/RtkSolution'
import { SolutionFileOrder } from '@/core/gnsslib/SolutionFileOrder'
import { mbExample, mbHeader, mbRow, mbSingle } from '../fixtures/moving-base'

describe('StarRTK Moving Base position records', () => {
  it('normalizes a backward pass across a GPS week with arbitrary chunk boundaries', () => {
    const lines = [
      mbHeader,
      mbRow({ gps_week: 2312, sow_s: 1 }),
      mbRow({ gps_week: 2312, sow_s: 0 }),
      mbRow({ sow_s: 604799 }),
    ]
    const input = lines.join('\r\n')
    let output = ''
    const order = new SolutionFileOrder((text) => {
      output += text
    })
    for (let i = 0; i < input.length; i += 77) order.push(input.slice(i, i + 77))
    order.finish()
    expect(output.trim().split('\n')).toEqual([lines[0], lines[3], lines[2], lines[1]])
  })
  it.each([' ', '\t', ',', ';', '|'])('reads the correct fields using %j', (sep) => {
    const parser = new RtkSolutionParser()
    const header = (sep === ',' ? '' : '% ') + mbHeader.replaceAll(' ', sep)
    expect(detectGnssTextParser(header + '\n')).toBe('rtklib-pos')
    parser.addLine(header)
    const row = parser.addLine(mbRow({ length_error_m: null }, sep))!
    expect(row.latitude).toBeCloseTo(39.98075293, 7)
    expect(row.longitude).toBeCloseTo(116.47683413, 7)
    expect(row).toMatchObject({
      format: 'moving-base',
      time: '2024/04/23 09:36:57.400',
      quality: 1,
      satellites: 9,
      age: null,
      sde: 0.008069,
      sdn: 0.0075238,
      sdu: 0.01728116,
      sdne: -0.00636468,
      sdun: -0.00309776,
      sdeu: -0.00455551,
      movingBase: {
        heading: 37.62245246,
        pitch: 2.81022963,
        lengthError: null,
        base: [-2181977.993841, 4380807.244784, 4076387.353217],
      },
    })
  })

  it('preserves empty CSV columns and keeps Q5 without a baseline', () => {
    const record = new RtkSolutionParser().addLine(mbSingle)
    expect(record).toMatchObject({
      quality: 5,
      satellites: 31,
      ratio: null,
      movingBase: { base: null, heading: null, pitch: null },
    })
    expect(parseTrackFile(mbExample)?.points.map((row) => row.quality)).toEqual([4, 4, 1, 5])
  })

  it('honors independent validity flags while retaining raw diagnostics', () => {
    const solution = new RtkSolutionParser().addLine(mbRow({ heading_valid: 0 }))
    expect(solution?.movingBase).toMatchObject({
      heading: null,
      rawHeading: 37.62245246,
      pitch: 2.81022963,
    })
  })

  it('keeps the 27-column legacy contract without inventing missing quality or satellites', () => {
    const row = new RtkSolutionParser().addLine(mbRow({ fixed: 0, heading_valid: 0 }, ',', 27))
    expect(row?.movingBase).toMatchObject({ legacy: true, quality: null, heading: null })
    expect(row?.satellites).toBeNull()
    expect(row?.ratio).toBeNull()
  })

  it('rejects corrupt or truncated MB rows instead of displaying five position flags', () => {
    for (const text of [
      mbRow({ rover_x_m: 0, rover_y_m: 0, rover_z_m: 0 }),
      mbRow({ Q: 99 }),
      mbRow().split(' ').slice(0, 23).join(' '),
      mbRow({ heading_valid: 3 }),
    ]) {
      expect(new RtkSolutionParser().addLine(text)).toBeNull()
    }
    const parser = new RtkSolutionParser()
    parser.addLine('% format    : moving-base')
    expect(parser.addLine('2311 207418 1 1 1 1 1')).toBeNull()
    parser.reset()
    expect(parser.addLine(mbRow({}, ','))?.format).toBe('moving-base')
    expect(parser.addLine('2311,207418,1,1,1,1,1')).toBeNull()
    parser.reset()
    expect(parser.addLine('2311 207418 39 116 52 1 12')?.format).toBe('llh')
  })
})
