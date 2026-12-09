export function fileFromGnssProfile(sourcePath: string, file: string): string {
  if (!file || /^(?:[A-Za-z]:[\\/]|[\\/])/.test(file)) return file
  const separator = Math.max(sourcePath.lastIndexOf('/'), sourcePath.lastIndexOf('\\'))
  return sourcePath.slice(0, separator + 1) + file
}
