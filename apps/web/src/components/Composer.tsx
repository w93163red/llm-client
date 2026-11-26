import { ArrowUp } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ConfigChoice, SessionView } from '@mishu/protocol'
import type { PromptOutcome } from '../attachments/outcome.ts'
import type { PromptAttachments } from '../attachments/prompt.ts'
import { useAttachments } from '../attachments/useAttachments.ts'
import { placeholderFor, sendKeyLabel } from '../composer/sendKey.ts'
import { useComposerKeys } from '../composer/useComposerKeys.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import { useWritingUi } from '../state/writing.tsx'
import { AgentTile } from './AgentTile.tsx'
import { AttachButton, AttachDropZone, AttachmentTray } from './Attachments.tsx'
import { ConfigSettings } from './ConfigSettings.tsx'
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
  onSend: (text: string, attachments: PromptAttachments) => Promise<void>
  onStop: () => void
  onConfig?: ((configId: string, value: ConfigChoice) => Promise<void>) | undefined
  outcome?: PromptOutcome
}

export function Composer({ session, usage, running, onSend, onStop, onConfig, outcome }: ComposerProps) {
  const [text, setText] = useState('')
  const [failure, setFailure] = useState<string | null>(null)
  const { quoted } = useWritingUi()
  const quotedSeen = useRef(quoted?.nonce ?? 0)
  useEffect(() => {
    if (quoted === null || quoted.nonce === quotedSeen.current) return
    quotedSeen.current = quoted.nonce
    setText((current) => (current === '' || /\s$/.test(current) ? `${current}${quoted.text}` : `${current} ${quoted.text}`))
  }, [quoted])
  const meter = usage ?? session.usage ?? null
  const onRejected = useCallback((original: string, reason: string) => {
    setText((current) => (current === '' ? original : current))
    setFailure(`Not sent: ${reason}. Your message and its attachments are back in the composer.`)
  }, [])
  const attachments = useAttachments({ agent: session.agent, outcome, onRejected })
  const canSend = (text.trim() !== '' || attachments.images.length > 0 || attachments.files.length > 0) && attachments.settled
  const stopping = running && text.trim() === '' && attachments.items.length === 0

  const send = async () => {
    const message = text.trim()
    if (!canSend) return
    const sent = attachments.take(message)
    const { images, files } = attachments
    setText('')
    setFailure(null)
    try {
      await onSend(message, { images, files, mentions: [] })
    } catch {
      setText(message)
      attachments.restore(sent)
      setFailure('Not sent: the server did not take the message. Your text is back in the box.')
    }
  }

  const keys = useComposerKeys(() => { void send() })

  return (
    <AttachDropZone attachments={attachments} className={styles['composer']} data-testid="composer">
      <AttachmentTray attachments={attachments} />
      <textarea
        className={styles['editor']}
        aria-label="Message"
        placeholder={placeholderFor('Ask anything…', keys.mode)}
        rows={1}
        value={text}
        onChange={(event) => { setText(event.target.value) }}
        {...keys.props}
      />
      {failure !== null && <div className={styles['failure']} role="alert">{failure}</div>}
      <div className={styles['bar']}>
        <AttachButton attachments={attachments} className={styles['plus']} />
        <span className={styles['chip']} title="Agent" data-testid="composer-agent">
          <AgentTile agent={session.agent} />
          {AGENT_NAMES[session.agent]}
        </span>
        <span className={styles['spacer']} />
        {meter !== null && <ContextMeter used={meter.used} size={meter.size} />}
        <ConfigSettings options={session.configOptions ?? []} onChange={onConfig} onFailure={setFailure} />
        <button
          type="button"
          className={styles['send']}
          aria-label={stopping ? 'Stop' : 'Send'}
          title={stopping ? 'Stop' : `Send (${sendKeyLabel(keys.mode)})`}
          data-testid={stopping ? 'stop-button' : 'send-button'}
          data-send-key={keys.mode}
          disabled={!stopping && !canSend}
          onClick={stopping ? onStop : () => void send()}
        >
          {stopping ? <span className={styles['stop']} /> : <ArrowUp />}
        </button>
      </div>
    </AttachDropZone>
  )
}
