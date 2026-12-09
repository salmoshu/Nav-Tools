// UTC dates on which the GPS-UTC offset changed after the GPS epoch.
const leapDates = [
  [2017, 1],
  [2015, 7],
  [2012, 7],
  [2009, 1],
  [2006, 1],
  [1999, 1],
  [1997, 7],
  [1996, 1],
  [1994, 7],
  [1993, 7],
  [1992, 7],
  [1991, 1],
  [1990, 1],
  [1988, 1],
  [1985, 7],
  [1983, 7],
  [1982, 7],
  [1981, 7],
].map(([year, month], index, dates) => ({
  utc: Date.UTC(year, month - 1, 1),
  offset: (dates.length - index) * 1000,
}))

export function utcToGpsOffset(utcTimeMs: number): number {
  return leapDates.find(({ utc }) => utcTimeMs >= utc)?.offset ?? 0
}

export function gpsTimeToUtc(gpsTimeMs: number): number {
  const offset = leapDates.find(({ utc, offset }) => gpsTimeMs >= utc + offset)?.offset ?? 0
  return gpsTimeMs - offset
}
