const MINUTE = 60
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export function secondsBetween(fromIso: string, nowMs: number): number {
  return Math.max(0, Math.floor((nowMs - Date.parse(fromIso)) / 1000))
}

export function formatElapsed(seconds: number): string {
  if (seconds < MINUTE) return `${String(seconds)}s`
  return `${String(Math.floor(seconds / MINUTE))}m ${String(seconds % MINUTE)}s`
}

export function formatCompact(seconds: number): string {
  if (seconds < MINUTE) return seconds < 5 ? 'now' : `${String(seconds)}s`
  if (seconds < HOUR) return `${String(Math.floor(seconds / MINUTE))}m`
  if (seconds < DAY) return `${String(Math.floor(seconds / HOUR))}h`
  return `${String(Math.floor(seconds / DAY))}d`
}

export function formatClock(iso: string): string {
  const date = new Date(iso)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

export function basename(path: string): string {
  const parts = path.split('/').filter((part) => part !== '')
  return parts.at(-1) ?? path
}
