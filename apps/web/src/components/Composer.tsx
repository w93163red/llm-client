import { ArrowUp, Plus, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import type { KeyboardEvent } from 'react'
import type { SessionSummary } from '../api/types.ts'
import { cx } from '../lib/cx.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import { AgentTile } from './AgentTile.tsx'
import styles from './Composer.module.css'

const RING = 2 * Math.PI * 5.25

function compactTokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(n)
}

export function ContextMeter({ used, size }: { used: number; size: number }) {
  const fraction = size === 0 ? 0 : Math.min(1, used / size)
  return (
    <span className={styles['ctx']} title={`${compactTokens(used)} / ${compactTokens(size)}`} aria-label="Context window used" data-testid="context-meter">
      <svg viewBox="0 0 14 14" aria-hidden="true">
        <circle cx="7" cy="7" r="5.25" fill="none" stroke="currentColor" strokeOpacity=".25" strokeWidth="1.5" />
        <circle
          cx="7" cy="7" r="5.25" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"
          strokeDasharray={`${(fraction * RING).toFixed(2)} ${RING.toFixed(2)}`} transform="rotate(-90 7 7)"
        />
      </svg>
      {`Context ${String(Math.round(fraction * 100))}%`}
    </span>
  )
}

export interface ComposerProps {
  session: SessionSummary
  usage: { used: number; size: number } | null
  running: boolean
  onSend: (text: string) => Promise<void>
  onStop: () => void
}

export function Composer({ session, usage, running, onSend, onStop }: ComposerProps) {
  const [text, setText] = useState('')
  const [failure, setFailure] = useState<string | null>(null)
  const meter = usage ?? session.usage ?? null
  const model = session.config['model']
  const effort = session.config['effort']
  const canSend = text.trim() !== ''
  const stopping = running && !canSend

  const send = async () => {
    const message = text.trim()
    if (message === '') return
    setText('')
    setFailure(null)
    try {
      await onSend(message)
    } catch {
      setText(message)
      setFailure('Not sent: the server did not take the message. Your text is back in the box.')
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void send()
    }
  }

  return (
    <div className={styles['composer']} data-testid="composer">
      <textarea
        className={styles['editor']}
        aria-label="Message"
        placeholder="Ask anything…"
        rows={1}
        value={text}
        onChange={(event) => { setText(event.target.value) }}
        onKeyDown={onKeyDown}
      />
      {failure !== null && <div className={styles['failure']} role="alert">{failure}</div>}
      <div className={styles['bar']}>
        <button type="button" className={styles['plus']} title="Attach" aria-label="Attach" disabled>
          <Plus />
        </button>
        <span className={styles['chip']} title="Agent" data-testid="composer-agent">
          <AgentTile agent={session.agent} />
          {AGENT_NAMES[session.agent]}
        </span>
        <span className={styles['chip']} title="Permission mode" data-testid="composer-mode">
          <ShieldCheck />
          {session.agentMode ?? 'Default permissions'}
        </span>
        <span className={styles['spacer']} />
        {meter !== null && <ContextMeter used={meter.used} size={meter.size} />}
        {model !== undefined && (
          <span className={cx(styles['chip'], styles['model'])} title="Model and effort" data-testid="composer-model">
            {model}
            {effort !== undefined && <span className={styles['effort']}>{effort}</span>}
          </span>
        )}
        <button
          type="button"
          className={styles['send']}
          aria-label={stopping ? 'Stop' : 'Send'}
          title={stopping ? 'Stop' : 'Send'}
          data-testid={stopping ? 'stop-button' : 'send-button'}
          disabled={!running && !canSend}
          onClick={stopping ? onStop : () => void send()}
        >
          {stopping ? <span className={styles['stop']} /> : <ArrowUp />}
        </button>
      </div>
    </div>
  )
}
