import { calculateNmeaChecksum } from '../../src/core/data/NmeaStreamParser'

export function sentence(body: string) {
  const raw = '$' + body
  return raw + '*' + calculateNmeaChecksum(raw) + '\r\n'
}

export function nmeaFix(time: string, date = '230424') {
  return (
    sentence('GPRMC,' + time + ',A,3100.0,S,12100.0,W,0,89.75,' + date + ',,,A') +
    sentence('GPGGA,' + time + ',3100.0,S,12100.0,W,4,12,1.0,10.0,M,20.0,M,0.5,')
  )
}

export const headingExample = [
  nmeaFix('235959.00'),
  sentence('GNHDT,359.80,T'),
  sentence('GNTHS,359.90,A'),
  nmeaFix('235959.50'),
  sentence('GPHDT,0.20,T'),
  nmeaFix('000000.00', '240424'),
  sentence('GNHDT,0.30,T'),
  sentence('GNTHS,,V'),
  sentence('GPHDT,1.00,T'),
  nmeaFix('000000.50', '240424'),
  nmeaFix('000001.00', '240424'),
  sentence('GNTHS,0.5,A'),
].join('')
