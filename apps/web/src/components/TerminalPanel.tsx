import { Plus, X } from 'lucide-react'
import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { messageOf } from '@mishu/protocol'
import type { TerminalExit, TerminalInfo } from '@mishu/protocol'
import { cx } from '../lib/cx.ts'
import { lazyNamed } from '../lib/lazyNamed.ts'
import { useApi } from '../state/api-context.tsx'
import { useHeightPane } from '../state/usePane.ts'
import { IconButton } from './IconButton.tsx'
import { ResizeHandle } from './ResizeHandle.tsx'
import styles from './TerminalPanel.module.css'

const TerminalView = lazyNamed(() => import('./TerminalView.tsx'), 'TerminalView')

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
      <header className={styles['head']}>
        <div className={styles['tabs']} role="tablist">
          {(terminals ?? []).map((t, index) => (
            <div key={t.id} className={cx(styles['tab'], t.id === activeId && styles['current'], (t.exit ?? exits[t.id]) !== undefined && styles['exited'])}>
              <button type="button" role="tab" aria-selected={t.id === activeId} className={styles['tabName']} data-testid="terminal-tab" onClick={() => { setActiveId(t.id) }}>
                {`Terminal ${String(index + 1)}`}
              </button>
              <IconButton icon={X} label={`Close terminal ${String(index + 1)}`} size="sm" data-testid="terminal-close" onClick={() => { close(t.id) }} />
            </div>
          ))}
          <IconButton icon={Plus} label="New terminal" size="sm" data-testid="terminal-new" onClick={add} />
        </div>
        <IconButton icon={X} label="Hide terminal" size="sm" onClick={onHide} />
      </header>
      {error !== null && <div className={styles['error']} role="alert" data-testid="terminal-error">{error}</div>}
      {active !== undefined ? (
        <Suspense fallback={<div className={styles['empty']}>Starting a shell</div>}>
          <TerminalView key={active.id} terminal={active} onExit={markExited} />
        </Suspense>
      ) : (
        error === null && <div className={styles['empty']}>{terminals === null ? 'Starting a shell' : 'No terminal open'}</div>
      )}
    </section>
  )
}
