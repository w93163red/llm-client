const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const

export function formatWhen(iso: string, now: number): string {
  const date = new Date(iso)
  const today = new Date(now)
  const clock = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  if (date.toDateString() === today.toDateString()) return clock
  return `${MONTHS[date.getMonth()] ?? ''} ${String(date.getDate())}`
}

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

export function formatAgo(iso: string, now: number): string {
  const elapsed = Math.max(0, now - new Date(iso).getTime())
  if (elapsed < MINUTE_MS) return 'just now'
  if (elapsed < HOUR_MS) return `${String(Math.floor(elapsed / MINUTE_MS))} min ago`
  if (elapsed < DAY_MS) return `${String(Math.floor(elapsed / HOUR_MS))} h ago`
  return `${String(Math.floor(elapsed / DAY_MS))} d ago`
}
