import { ListEnd, Pencil, X } from 'lucide-react'
import { useState } from 'react'
import { messageOf } from '@mishu/protocol'
import { cn } from '../lib/utils.ts'
import { actionLineOf } from '../a2ui/action-line.ts'
import type { UnsentMessage } from '@mishu/protocol'
import { Button } from './ui/button.tsx'
import { Item } from './ui/item.tsx'
import { Textarea } from './ui/textarea.tsx'
import { Trace, TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, traceIcon, TraceLine, TraceTitle } from './ui/trace.tsx'

export interface QueuedMessagesProps {
  messages: readonly UnsentMessage[]
  onEdit: (messageId: string, text: string) => Promise<void>
  onRemove: (messageId: string) => Promise<void>
  paused: boolean
  onResume: () => Promise<void>
}

interface Editing {
  readonly id: string
  readonly draft: string
}

function attachmentNote(message: UnsentMessage): string {
  const count = message.images.length + (message.files?.length ?? 0)
  return count === 0 ? '' : `${String(count)} attachment${count === 1 ? '' : 's'}`
}

function shownText(message: UnsentMessage): string {
  const line = message.origin === 'a2ui' ? actionLineOf(message.text, message.actionSummary) : undefined
  if (line !== undefined) return line.detail === '' ? line.headline : `${line.headline}: ${line.detail}`
  return message.text === '' ? attachmentNote(message) : message.text
}

export function QueuedMessages({ messages, onEdit, onRemove, paused, onResume }: QueuedMessagesProps) {
  const [editing, setEditing] = useState<Editing | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  if (messages.length === 0) return null

  const draft = paused && messages.length === 1 && messages[0]?.draft === true
  const label = draft ? 'Draft message' : paused ? 'Queued messages, paused' : 'Messages queued for after this turn'
  const heading = draft ? 'Draft ready to send.' : paused
    ? `Queue paused after Stop (${String(messages.length)}). Nothing is sent until you resume it.`
    : `Queued, sent in order after this turn (${String(messages.length)})`

  const attempt = async (work: () => Promise<void>) => {
    setProblem(null)
    try {
      await work()
    } catch (error) {
      setProblem(messageOf(error))
    }
  }
  const save = (id: string, draft: string) =>
    attempt(async () => {
      await onEdit(id, draft)
      setEditing(null)
    })

  return (
    <Trace className="px-3" data-testid="queued-messages" data-paused={paused ? 'true' : 'false'} role="group" aria-label={label}>
      <TraceCollapsible defaultOpen>
        <div className="flex items-center gap-2">
          <TraceCollapsibleTrigger className="min-w-0 flex-1 text-xs">
            <TraceLine className="text-xs">
              <ListEnd data-slot="trace-icon" className={traceIcon()} />
              <TraceTitle>{heading}</TraceTitle>
            </TraceLine>
          </TraceCollapsibleTrigger>
          {paused && (
            <Button size="xs" className="flex-none rounded-xl" data-testid="queued-resume" onClick={() => void attempt(onResume)}>
              {draft ? 'Send draft' : 'Resume queue'}
            </Button>
          )}
        </div>
        <TraceCollapsibleContent className="mt-1 flex flex-col gap-1 border-l-0 pl-0">
          {messages.map((message) => (
            <Item key={message.id} size="xs" variant="muted" className={cn('min-w-0 flex-nowrap gap-1.5 rounded-xl py-1 pr-1 pl-2.5 text-[13px] text-muted-foreground', paused && 'opacity-85')} data-testid="queued-message">
              {editing?.id === message.id ? (
                <>
                  <Textarea
                    className="min-h-0 min-w-0 flex-1 resize-y rounded-lg px-1.5 py-1 text-[13px] md:text-[13px]"
                    value={editing.draft}
                    rows={2}
                    aria-label="Edit queued message"
                    data-testid="queued-edit-input"
                    autoFocus
                    onChange={(event) => { setEditing({ id: message.id, draft: event.target.value }) }}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') setEditing(null)
                      else if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                        event.preventDefault()
                        void save(message.id, editing.draft)
                      }
                    }}
                  />
                  <Button variant="secondary" size="xs" className="flex-none rounded-lg" data-testid="queued-save" onClick={() => void save(message.id, editing.draft)}>Save</Button>
                  <Button variant="secondary" size="xs" className="flex-none rounded-lg" data-testid="queued-cancel" onClick={() => { setEditing(null); setProblem(null) }}>Cancel</Button>
                </>
              ) : (
                <>
                  <span className="line-clamp-2 min-w-0 flex-1 text-left [overflow-wrap:anywhere] whitespace-pre-wrap" title={message.text} data-testid="queued-text">{shownText(message)}</span>
                  {message.text !== '' && attachmentNote(message) !== '' && <span className="flex-none text-xs text-muted-foreground/70">{attachmentNote(message)}</span>}
                  {message.origin !== 'a2ui' && (
                    <Button variant="ghost" size="icon-xs" className="flex-none rounded-full" aria-label="Edit queued message" title="Edit" data-testid="queued-edit" onClick={() => { setProblem(null); setEditing({ id: message.id, draft: message.text }) }}>
                      <Pencil />
                    </Button>
                  )}
                  <Button variant="ghost" size="icon-xs" className="flex-none rounded-full" aria-label="Remove queued message" title="Remove" data-testid="queued-remove" onClick={() => void attempt(() => onRemove(message.id))}>
                    <X />
                  </Button>
                </>
              )}
            </Item>
          ))}
          {problem !== null && <div className="px-1.5 text-xs text-destructive" role="alert" data-testid="queued-problem">{problem}</div>}
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  )
}
