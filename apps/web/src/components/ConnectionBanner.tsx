import { useSyncExternalStore } from 'react'
import { getConnection, probeServer, subscribeConnection } from '../api/reach.ts'
import type { Connection } from '../api/reach.ts'
import { cn } from '../lib/utils.ts'
import { Alert, AlertDescription } from './ui/alert.tsx'
import { Button } from './ui/button.tsx'

const useConnection = (): Connection => useSyncExternalStore(subscribeConnection, getConnection, getConnection)

export function ConnectionBanner() {
  const connection = useConnection()
  if (connection.state === 'online') return null
  const failed = connection.state === 'failed'
  return (
    <Alert
      role={failed ? 'alert' : 'status'}
      data-state={connection.state}
      data-testid="connection-banner"
      className={cn(
        'fixed bottom-3 left-[calc(var(--rail-w)+12px)] z-80 flex w-auto max-w-[min(420px,calc(100vw-var(--rail-w)-24px))] items-center gap-3 rounded-(--r-md) border-0 py-2 pr-2 pl-3 text-[13px] leading-[18px] text-foreground shadow-(--elev-prominent)',
        failed && 'bg-(--error-tertiary) text-destructive',
      )}
    >
      <AlertDescription className="min-w-0 text-inherit [overflow-wrap:anywhere]">{connection.message}</AlertDescription>
      {failed && <Button size="sm" className="flex-none rounded-(--r-md) font-medium" onClick={() => { void probeServer() }}>Retry</Button>}
    </Alert>
  )
}
