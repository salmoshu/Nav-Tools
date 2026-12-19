// Leave room for the icon and close button in a compact, two-to-three line toast.
const MAX_COLUMNS = 108

function columns(text: string): number {
  let width = 0
  for (const char of text) width += char.charCodeAt(0) < 0x1100 ? 1 : 2
  return width
}

function shorten(text: string): string {
  if (columns(text) <= MAX_COLUMNS) return text

  // Prefer the complete explanation over an unfinished diagnostic paragraph.
  const sentence = text.match(/^.{8,}?[。！？](?=.)|^.{8,}?[.!?](?=\s)/u)?.[0]
  if (sentence && columns(sentence) <= MAX_COLUMNS) return sentence

  // Keep both the operation and the final filename / code even for a single long token.
  const chars = Array.from(text)
  const tail = chars.slice(-18).join('').trimStart()
  let remaining = MAX_COLUMNS - columns(tail) - 2
  let end = 0
  while (end < chars.length && (remaining -= columns(chars[end])) >= 0) end++
  const prefix = chars.slice(0, end).join('').trimEnd()
  return prefix + '…' + tail
}

/** Format a transient notification. Logs and validation details keep the original text. */
export function notificationText(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^(?:failed|失败|标定失败)[ \t]*(?:[\r\n]+|(?=Error invoking remote method))/i, '')
    .replace(/Error invoking remote method ['"][^'"\r\n]+['"]:\s*/gi, '')
    .replace(/(^|[:：]\s*)(?:(?:Type|Range|Reference|Syntax)?Error:\s*)+/gim, '$1')
    .replace(/(\b(?:rtsps?|https?|sftp):\/\/)[^\s/]+@/gi, '$1')
    .trim()
  const lines = cleaned
    .split(/[\r\n]+/)
    .map((line) => line.trim())
    .filter((line) => line && !/^at\s+(?:.*\(|[^\s]+:\d+:\d+|async\s)/.test(line))

  if (lines.length > 1 && /^(command failed|traceback\b|ffmpeg version\b)/i.test(lines[0])) {
    // A command line or banner can be enormous. Show the reason from stderr instead.
    const cause = lines
      .slice(1)
      .findLast((line) => /error|failed|denied|not found|失败|无效|拒绝/i.test(line))
    return shorten(cause ?? lines[1])
  }
  const first = lines[0] ?? (cleaned || 'Error')
  if (lines[1] && /[:：]$/.test(first)) return shorten(first + ' ' + lines[1])
  return shorten(first)
}
