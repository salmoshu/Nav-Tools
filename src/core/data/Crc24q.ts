// —— CRC24Q（RTCM3 校验，多项式 0x1864CFB） ——

const CRC24Q_TABLE = buildCrc24qTable()

function buildCrc24qTable(): Uint32Array {
  const table = new Uint32Array(256)
  for (let b = 0; b < 256; b++) {
    let crc = b << 16
    for (let i = 0; i < 8; i++) {
      crc <<= 1
      if (crc & 0x1000000) crc ^= 0x1864cfb
    }
    table[b] = crc & 0xffffff
  }
  return table
}

export function crc24q(bytes: Uint8Array, offset: number, length: number): number {
  let crc = 0
  for (let i = 0; i < length; i++) {
    crc = (((crc << 8) & 0xffffff) ^ CRC24Q_TABLE[((crc >> 16) ^ bytes[offset + i]) & 0xff]) >>> 0
  }
  return crc & 0xffffff
}
