import { ArrowUp, Square } from 'lucide-react'
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { messageOf } from '@mishu/protocol'
import type { AgentCommand, AgentId, ConfigChoice, ConfigOption, PromptDelivery, SessionView } from '@mishu/protocol'
import type { PromptOutcome } from '../attachments/outcome.ts'
import type { PromptAttachments } from '../attachments/prompt.ts'
import { useAttachments } from '../attachments/useAttachments.ts'
import type { Attachments } from '../attachments/useAttachments.ts'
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
import { Context } from './ai/context.tsx'
import { Badge } from './ui/badge.tsx'
import { ComposerFrame } from './ComposerFrame.tsx'
import { InputGroupAddon, InputGroupButton } from './ui/input-group.tsx'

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

const NO_OPTIONS: readonly ConfigOption[] = []

interface ComposerToolsProps {
  attachments: Attachments
  agent: AgentId
  hint: string | null
  meter: { used: number; size: number } | null
  options: readonly ConfigOption[]
  onConfig: ((configId: string, value: ConfigChoice) => Promise<void>) | undefined
  onFailure: (message: string | null) => void
}

const ComposerTools = memo(
  function ComposerTools({ attachments, agent, hint, meter, options, onConfig, onFailure }: ComposerToolsProps) {
    return (
      <>
        <AttachButton attachments={attachments} className={undefined} />
        <Badge variant="outline" className="h-7 min-w-0 gap-1.5 px-2 max-[520px]:shrink text-[13px] text-muted-foreground [&>svg]:size-4!" title="Agent" data-testid="composer-agent">
          <AgentTile agent={agent} />
          <span className="truncate">{AGENT_NAMES[agent]}</span>
        </Badge>
        {hint !== null && <span className="min-w-0 shrink-[8] truncate px-1 text-xs font-normal text-muted-foreground/70 max-[520px]:hidden" data-testid="composer-delivery">{hint}</span>}
        <span className="flex-1" />
        {meter !== null && <Context used={meter.used} size={meter.size} />}
        <ConfigSettings options={options} onChange={onConfig} onFailure={onFailure} />
      </>
    )
  },
  (before, after) =>
    before.agent === after.agent && before.hint === after.hint && before.meter === after.meter && before.options === after.options && before.onConfig === after.onConfig && before.onFailure === after.onFailure &&
    before.attachments.available === after.attachments.available && before.attachments.support === after.attachments.support && before.attachments.add === after.attachments.add,
)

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
    <AttachDropZone attachments={attachments} className="@container/composer relative z-1 flex flex-col gap-2" data-testid="composer">
      {onEditQueued !== undefined && onRemoveQueued !== undefined && onResumeQueue !== undefined && <QueuedMessages messages={session.unsent} onEdit={onEditQueued} onRemove={onRemoveQueued} paused={session.queuePaused === true} onResume={onResumeQueue} />}
      <ComposerFrame>
        <AttachmentTray attachments={attachments} />
        <MentionStrip paths={liveMentions} onRemove={(path) => { setText(withoutMention(text, path)); setMentioned((current) => current.filter((entry) => entry !== path)) }} />
        <ComposerField input={input} placeholder={running ? copy.placeholder : placeholderFor('Ask anything…', input.mode)} rows={1} />
        {failure !== null && <div className="px-4 text-xs text-destructive" role="alert">{failure}</div>}
        <InputGroupAddon align="block-end" className="min-w-0 gap-1 px-2 pb-2">
          <ComposerTools attachments={attachments} agent={session.agent} hint={running ? copy.hint : null} meter={meter} options={session.configOptions ?? NO_OPTIONS} onConfig={onConfig} onFailure={setFailure} />
          <InputGroupButton
            variant="default"
            size="icon-sm"
            className="ml-1 rounded-full"
            aria-label={stopping ? 'Stop' : 'Send'}
            title={stopping ? 'Stop' : running ? copy.title : `Send (${sendKeyLabel(input.mode)})`}
            data-testid={stopping ? 'stop-button' : 'send-button'}
            data-send-key={input.mode}
            {...(running && !stopping ? { 'data-delivery': steerable ? 'now' : 'queue' } : {})}
            disabled={!stopping && !canSend}
            onClick={stopping ? onStop : () => void send()}
          >
            {stopping ? <Square className="fill-current" /> : <ArrowUp />}
          </InputGroupButton>
        </InputGroupAddon>
      </ComposerFrame>
    </AttachDropZone>
  )
}
