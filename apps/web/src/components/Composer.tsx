import { ArrowUp, ShieldCheck } from 'lucide-react'
import { useCallback, useState } from 'react'
import type { KeyboardEvent } from 'react'
import type { SessionView } from '@mishu/protocol'
import type { PromptOutcome } from '../attachments/outcome.ts'
import { useAttachments } from '../attachments/useAttachments.ts'
import { cx } from '../lib/cx.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import { AgentTile } from './AgentTile.tsx'
import { AttachButton, AttachDropZone, AttachmentTray } from './Attachments.tsx'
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
  session: SessionView
  usage: { used: number; size: number } | null
  running: boolean
  onSend: (text: string, images?: readonly string[]) => Promise<void>
  onStop: () => void
  outcome?: PromptOutcome
}

export function Composer({ session, usage, running, onSend, onStop, outcome }: ComposerProps) {
  const [text, setText] = useState('')
  const [failure, setFailure] = useState<string | null>(null)
  const meter = usage ?? session.usage ?? null
  const model = session.config['model']
  const effort = session.config['effort']
  const onRejected = useCallback((original: string, reason: string) => {
    setText((current) => (current === '' ? original : current))
    setFailure(`Not sent: ${reason}. Your message and its images are back in the composer.`)
  }, [])
  const attachments = useAttachments({ agent: session.agent, outcome, onRejected })
  const canSend = (text.trim() !== '' || attachments.images.length > 0) && attachments.settled
  const stopping = running && text.trim() === '' && attachments.items.length === 0

  const send = async () => {
    const message = text.trim()
    if (!canSend) return
    const sent = attachments.take(message)
    const images = attachments.images
    setText('')
    setFailure(null)
    try {
      await (images.length > 0 ? onSend(message, images) : onSend(message))
    } catch {
      setText(message)
      attachments.restore(sent)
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
    <AttachDropZone attachments={attachments} className={styles['composer']} data-testid="composer">
      <AttachmentTray attachments={attachments} />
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
        <AttachButton attachments={attachments} className={styles['plus']} />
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
          disabled={stopping ? false : !canSend}
          onClick={stopping ? onStop : () => void send()}
        >
          {stopping ? <span className={styles['stop']} /> : <ArrowUp />}
        </button>
      </div>
    </AttachDropZone>
  )
}
