import { useEffect, useState } from 'react'
import { formatCompact, msUntilCompactChanges, secondsBetween } from '../lib/format.ts'

export function Age({ since }: { since: string }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setTimeout(() => { setNow(Date.now()) }, msUntilCompactChanges(since, now))
    return () => { clearTimeout(timer) }
  }, [since, now])
  return formatCompact(secondsBetween(since, now))
}
