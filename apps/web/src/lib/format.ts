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

export function msUntilCompactChanges(fromIso: string, nowMs: number): number {
  const elapsedMs = Math.max(0, nowMs - Date.parse(fromIso))
  const seconds = Math.floor(elapsedMs / 1000)
  const unit = seconds < MINUTE ? 1 : seconds < HOUR ? MINUTE : seconds < DAY ? HOUR : DAY
  const next = seconds < 5 ? 5 : (Math.floor(seconds / unit) + 1) * unit
  return Math.max(1, next * 1000 - elapsedMs)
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

const KIB = 1024
const MIB = KIB * KIB

export function formatBytes(bytes: number): string {
  if (bytes < KIB) return `${String(bytes)} B`
  if (bytes < MIB) return `${String(Math.round(bytes / KIB))} KB`
  return `${(bytes / MIB).toFixed(1).replace(/\.0$/, '')} MB`
}

export function formatAgo(seconds: number): string {
  const unit = (count: number, name: string) => `${String(count)} ${name}${count === 1 ? '' : 's'} ago`
  if (seconds < MINUTE) return 'just now'
  if (seconds < HOUR) return unit(Math.floor(seconds / MINUTE), 'minute')
  if (seconds < DAY) return unit(Math.floor(seconds / HOUR), 'hour')
  if (seconds < 60 * DAY) return unit(Math.floor(seconds / DAY), 'day')
  return unit(Math.floor(seconds / (30 * DAY)), 'month')
}
