export const WGS84_A = 6378137
export const WGS84_E2 = 6.6943799901413165e-3

export interface GeodeticPosition {
  latitude: number
  longitude: number
  /** Ellipsoidal height in metres. */
  height: number | null
}

export function llhToEcef(point: GeodeticPosition): [number, number, number] {
  const latitude = (point.latitude * Math.PI) / 180
  const longitude = (point.longitude * Math.PI) / 180
  const sinLatitude = Math.sin(latitude)
  const cosLatitude = Math.cos(latitude)
  const radius = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLatitude * sinLatitude)
  const h = point.height ?? 0
  return [
    (radius + h) * cosLatitude * Math.cos(longitude),
    (radius + h) * cosLatitude * Math.sin(longitude),
    (radius * (1 - WGS84_E2) + h) * sinLatitude,
  ]
}

export function createLocalFrame(origin: GeodeticPosition, ecef = llhToEcef(origin)) {
  const [x0, y0, z0] = ecef
  const latitude = (origin.latitude * Math.PI) / 180
  const longitude = (origin.longitude * Math.PI) / 180
  const sinLatitude = Math.sin(latitude)
  const cosLatitude = Math.cos(latitude)
  const sinLongitude = Math.sin(longitude)
  const cosLongitude = Math.cos(longitude)
  function fromEcef([x, y, z]: readonly number[]): [number, number, number] {
    const dx = x - x0
    const dy = y - y0
    const dz = z - z0
    return [
      -sinLongitude * dx + cosLongitude * dy,
      -sinLatitude * cosLongitude * dx - sinLatitude * sinLongitude * dy + cosLatitude * dz,
      cosLatitude * cosLongitude * dx + cosLatitude * sinLongitude * dy + sinLatitude * dz,
    ]
  }
  function project(point: GeodeticPosition): [number, number, number] {
    // A pure height change is exactly parallel to the local ellipsoid normal.
    if (point.latitude === origin.latitude && point.longitude === origin.longitude)
      return [0, 0, (point.height ?? 0) - (origin.height ?? 0)]
    return fromEcef(llhToEcef(point))
  }
  return { origin, fromEcef, project }
}
