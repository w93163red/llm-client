import { ArrowUp } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { messageOf } from '@mishu/protocol'
import type { AgentCommand, ConfigChoice, PromptDelivery, SessionView } from '@mishu/protocol'
import type { PromptOutcome } from '../attachments/outcome.ts'
import type { PromptAttachments } from '../attachments/prompt.ts'
import { useAttachments } from '../attachments/useAttachments.ts'
import { mentionsStillIn, withoutMention } from '../composer/completion.ts'
import { runningCopy } from '../composer/delivery.ts'
import { placeholderFor, sendKeyLabel } from '../composer/sendKey.ts'
import { useComposerInput } from '../composer/useComposerInput.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import { peekDraft, takeDraft } from '../state/draft.ts'
import { useWritingUi } from '../state/writing.tsx'
import { QueuedMessages } from './QueuedMessages.tsx'
import { AgentTile } from './AgentTile.tsx'
import { AttachButton, AttachDropZone, AttachmentTray } from './Attachments.tsx'
import { MentionStrip } from './Chips.tsx'
import { ComposerField } from './ComposerField.tsx'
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
  commands?: readonly AgentCommand[]
  running: boolean
  onSend: (text: string, attachments: PromptAttachments, deliver: PromptDelivery) => Promise<void>
  onStop: () => void
  onEditQueued?: ((messageId: string, text: string) => Promise<void>) | undefined
  onRemoveQueued?: ((messageId: string) => Promise<void>) | undefined
  onResumeQueue?: (() => Promise<void>) | undefined
  onConfig?: ((configId: string, value: ConfigChoice) => Promise<void>) | undefined
  outcome?: PromptOutcome
}

const NO_COMMANDS: readonly AgentCommand[] = []

export function Composer({ session, usage, commands = NO_COMMANDS, running, onSend, onStop, onEditQueued, onRemoveQueued, onResumeQueue, onConfig, outcome }: ComposerProps) {
  const [text, setText] = useState(() => peekDraft(session.id) ?? '')
  const [mentioned, setMentioned] = useState<readonly string[]>([])
  const [failure, setFailure] = useState<string | null>(null)
  const { quoted } = useWritingUi()
  const quotedSeen = useRef(quoted?.nonce ?? 0)
  useEffect(() => {
    if (quoted === null || quoted.nonce === quotedSeen.current) return
    quotedSeen.current = quoted.nonce
    setText((current) => (current === '' || /\s$/.test(current) ? `${current}${quoted.text}` : `${current} ${quoted.text}`))
  }, [quoted])
  const meter = usage ?? session.usage ?? null
  const onRejected = useCallback((original: string, reason: string, mentions: readonly string[]) => {
    setText((current) => (current === '' ? original : current))
    setMentioned((current) => (current.length === 0 ? mentions : current))
    setFailure(`Not sent: ${reason}. Your message and its attachments are back in the composer.`)
  }, [])
  const attachments = useAttachments({ agent: session.agent, outcome, onRejected })
  const canSend = (text.trim() !== '' || attachments.images.length > 0 || attachments.files.length > 0) && attachments.settled
  const stopping = running && text.trim() === '' && attachments.items.length === 0

  const steerable = session.steerable === true

  const send = async (pressed: PromptDelivery = 'now') => {
    const message = text.trim()
    if (!canSend) return
    const deliver = !running ? 'now' : steerable ? pressed : 'queue'
    const mentions = mentionsStillIn(message, mentioned)
    const sent = attachments.take(message, mentions)
    const { images, files } = attachments
    setText('')
    setMentioned([])
    setFailure(null)
    try {
      await onSend(message, { images, files, mentions }, deliver)
    } catch (error) {
      setText(message)
      setMentioned(mentions)
      attachments.restore(sent)
      setFailure(`Not sent: ${messageOf(error)}. Your text is back in the box.`)
    }
  }

  const input = useComposerInput({
    text,
    setText,
    commands,
    skillSource: session.agent === 'codex' ? 'announced' : null,
    cwd: session.cwd,
    onMention: (path) => { setMentioned((current) => (current.includes(path) ? current : [...current, path])) },
    onSend: (pressed) => { void send(pressed) },
  })
  const copy = runningCopy(steerable, input.mode)
  const liveMentions = mentionsStillIn(text, mentioned)
  const { focusEnd } = input
  useEffect(() => {
    if (takeDraft(session.id) !== undefined) focusEnd()
  }, [session.id, focusEnd])

  return (
    <AttachDropZone attachments={attachments} className={styles['composer']} data-testid="composer">
      {onEditQueued !== undefined && onRemoveQueued !== undefined && onResumeQueue !== undefined && <QueuedMessages messages={session.unsent} onEdit={onEditQueued} onRemove={onRemoveQueued} paused={session.queuePaused === true} onResume={onResumeQueue} />}
      <AttachmentTray attachments={attachments} />
      <MentionStrip paths={liveMentions} onRemove={(path) => { setText(withoutMention(text, path)); setMentioned((current) => current.filter((entry) => entry !== path)) }} />
      <ComposerField input={input} placeholder={running ? copy.placeholder : placeholderFor('Ask anything…', input.mode)} rows={1} />
      {failure !== null && <div className={styles['failure']} role="alert">{failure}</div>}
      <div className={styles['bar']}>
        <AttachButton attachments={attachments} className={styles['plus']} />
        <span className={styles['chip']} title="Agent" data-testid="composer-agent">
          <AgentTile agent={session.agent} />
          {AGENT_NAMES[session.agent]}
        </span>
        {running && <span className={styles['delivery']} data-testid="composer-delivery">{copy.hint}</span>}
        <span className={styles['spacer']} />
        {meter !== null && <ContextMeter used={meter.used} size={meter.size} />}
        <ConfigSettings options={session.configOptions ?? []} onChange={onConfig} onFailure={setFailure} />
        <button
          type="button"
          className={styles['send']}
          aria-label={stopping ? 'Stop' : 'Send'}
          title={stopping ? 'Stop' : running ? copy.title : `Send (${sendKeyLabel(input.mode)})`}
          data-testid={stopping ? 'stop-button' : 'send-button'}
          data-send-key={input.mode}
          {...(running && !stopping ? { 'data-delivery': steerable ? 'now' : 'queue' } : {})}
          disabled={!stopping && !canSend}
          onClick={stopping ? onStop : () => void send()}
        >
          {stopping ? <span className={styles['stop']} /> : <ArrowUp />}
        </button>
      </div>
    </AttachDropZone>
  )
}
