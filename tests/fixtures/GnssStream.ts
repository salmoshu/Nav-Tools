import { calculateNmeaChecksum } from '../../src/core/data/NmeaStreamParser'

const sentence = (body: string) => body + '*' + calculateNmeaChecksum(body)
export function* receiverEpochs(count: number, extraLines = 0) {
  const gsv = ['GP', 'GA'].flatMap((talker) =>
    Array.from({ length: 4 }, (_, i) => {
      const sats = Array.from(
        { length: 4 },
        (_, n) => String(i * 4 + n + 1).padStart(2, '0') + ',40,083,46',
      )
      return sentence('$' + talker + 'GSV,4,' + (i + 1) + ',16,' + sats.join(','))
    }),
  )
  const gsa = sentence('$GNGSA,A,3,01,02,03,04,05,06,07,08,09,10,11,12,1.2,0.8,1.0')
  const vtg = sentence('$GNVTG,87,T,,M,1.0,N,1.852,K,A')
  const start = Date.UTC(2025, 0, 1, 9, 23, 27, 800) - (count - 1) * 100
  for (let i = 0; i < count; i++) {
    const clock = new Date(start + i * 100).toISOString().slice(11, 23).replaceAll(':', '')
    const lines = [
      ...gsv,
      gsa,
      vtg,
      sentence('$GNGGA,' + clock + ',3100.00,N,12100.00,E,4,32,0.8,15,M,10,M,,'),
      sentence('$GNRMC,' + clock + ',A,3100.00,N,12100.00,E,1.0,87,010125,,,R'),
      sentence('$GNGST,' + clock + ',0.5,0.3,0.2,0,0.3,0.2,0.1'),
    ]
    if (i < extraLines) lines.push(sentence('$GNZDA,' + clock + ',01,01,2025,00,00'))
    yield lines
  }
}
