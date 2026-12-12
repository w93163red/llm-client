import { Plus, SquareTerminal, X } from 'lucide-react'
import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { messageOf } from '@mishu/protocol'
import type { TerminalExit, TerminalInfo } from '@mishu/protocol'
import { cn } from '../lib/utils.ts'
import { lazyNamed } from '../lib/lazyNamed.ts'
import { useApi } from '../state/api-context.tsx'
import { useHeightPane } from '../state/usePane.ts'
import { IconButton } from './IconButton.tsx'
import { ResizeHandle } from './ResizeHandle.tsx'
import { Tabs, TabsList, TabsTrigger } from './ui/tabs.tsx'
import styles from './TerminalPanel.module.css'

const TerminalView = lazyNamed(() => import('./TerminalView.tsx'), 'TerminalView')

const EMPTY = 'grid flex-1 place-items-center text-[13px] text-muted-foreground'
const DEFAULT_SIZE = { cols: 80, rows: 24 }

export function TerminalPanel({ sessionId, onHide }: { sessionId: string; onHide: () => void }) {
  const api = useApi()
  const dock = useRef<HTMLElement>(null)
  const pane = useHeightPane('terminal', dock)
  const [terminals, setTerminals] = useState<TerminalInfo[] | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [exits, setExits] = useState<Record<string, TerminalExit>>({})
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const unmounted = new AbortController()
    setTerminals(null)
    setActiveId(null)
    setError(null)
    api.terminals
      .list(sessionId)
      .then(async (listed) => {
        unmounted.signal.throwIfAborted()
        const all = listed.length > 0 ? listed : [await api.terminals.create(sessionId, DEFAULT_SIZE)]
        unmounted.signal.throwIfAborted()
        setTerminals(all)
        setActiveId(all[0]?.id ?? null)
      })
      .catch((failure: unknown) => {
        if (!unmounted.signal.aborted) setError(messageOf(failure))
      })
    return () => { unmounted.abort() }
  }, [api, sessionId])

  const add = useCallback(() => {
    api.terminals
      .create(sessionId, DEFAULT_SIZE)
      .then((created) => {
        setTerminals((current) => [...(current ?? []), created])
        setActiveId(created.id)
        setError(null)
      })
      .catch((failure: unknown) => { setError(messageOf(failure)) })
  }, [api, sessionId])

  const close = useCallback((id: string) => {
    api.terminals
      .close(id)
      .then(() => {
        const rest = (terminals ?? []).filter((t) => t.id !== id)
        setTerminals(rest)
        if (activeId === id) setActiveId(rest.at(-1)?.id ?? null)
      })
      .catch((failure: unknown) => { setError(messageOf(failure)) })
  }, [api, terminals, activeId])

  const markExited = useCallback((id: string, exit: TerminalExit) => {
    setExits((current) => ({ ...current, [id]: exit }))
  }, [])

  const active = terminals?.find((t) => t.id === activeId)

  return (
    <section ref={dock} className={styles['dock']} style={pane.height === 'auto' ? undefined : { height: pane.height }} aria-label="Terminal" data-testid="terminal-panel">
      <ResizeHandle
        {...pane.handle}
        label="Resize terminal"
        onCollapse={() => {
          pane.cancel()
          onHide()
        }}
      />
      <header className="flex h-[34px] flex-none items-center justify-between gap-2 border-b pr-2 pl-3">
        <SquareTerminal aria-hidden="true" className="size-3.5 flex-none text-muted-foreground" />
        <Tabs value={activeId ?? ''} onValueChange={(id: string) => { setActiveId(id) }} className="min-w-0 flex-1">
          <TabsList className="h-auto w-full min-w-0 justify-start gap-1 overflow-x-auto bg-transparent p-0">
            {(terminals ?? []).map((t, index) => (
              <div key={t.id} className={cn('inline-flex h-[26px] flex-none items-center gap-0.5 rounded-(--r-sm) pr-0.5 pl-1 hover:bg-muted', t.id === activeId && 'bg-accent text-foreground')}>
                <TabsTrigger value={t.id} className={cn('h-6 flex-none rounded-(--r-sm) bg-transparent px-1.5 text-xs data-active:bg-transparent data-active:text-foreground dark:data-active:bg-transparent', (t.exit ?? exits[t.id]) !== undefined && 'line-through')} data-testid="terminal-tab">
                  {`Terminal ${String(index + 1)}`}
                </TabsTrigger>
                <IconButton icon={X} label={`Close terminal ${String(index + 1)}`} size="sm" data-testid="terminal-close" onClick={() => { close(t.id) }} />
              </div>
            ))}
            <IconButton icon={Plus} label="New terminal" size="sm" data-testid="terminal-new" onClick={add} />
          </TabsList>
        </Tabs>
        <IconButton icon={X} label="Hide terminal" size="sm" onClick={onHide} />
      </header>
      {error !== null && <div className="flex-none px-3 py-2 text-xs text-destructive" role="alert" data-testid="terminal-error">{error}</div>}
      {active !== undefined ? (
        <Suspense fallback={<div className={EMPTY}>Starting a shell</div>}>
          <TerminalView key={active.id} terminal={active} onExit={markExited} />
        </Suspense>
      ) : (
        error === null && <div className={EMPTY}>{terminals === null ? 'Starting a shell' : 'No terminal open'}</div>
      )}
    </section>
  )
}
