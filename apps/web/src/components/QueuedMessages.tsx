import { ListEnd, Pencil, X } from 'lucide-react'
import { useState } from 'react'
import { messageOf } from '@mishu/protocol'
import { actionLineOf } from '../a2ui/action-line.ts'
import type { UnsentMessage } from '@mishu/protocol'
import styles from './QueuedMessages.module.css'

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
    <div className={styles['queue']} data-testid="queued-messages" data-paused={paused ? 'true' : 'false'} role="group" aria-label={label}>
      <div className={styles['heading']}>
        <ListEnd />
        <span className={styles['headingText']}>{heading}</span>
        {paused && (
          <button type="button" className={styles['resume']} data-testid="queued-resume" onClick={() => void attempt(onResume)}>
            {draft ? 'Send draft' : 'Resume queue'}
          </button>
        )}
      </div>
      {messages.map((message) => (
        <div key={message.id} className={styles['row']} data-testid="queued-message">
          {editing?.id === message.id ? (
            <>
              <textarea
                className={styles['edit']}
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
              <button type="button" className={styles['action']} data-testid="queued-save" onClick={() => void save(message.id, editing.draft)}>Save</button>
              <button type="button" className={styles['action']} data-testid="queued-cancel" onClick={() => { setEditing(null); setProblem(null) }}>Cancel</button>
            </>
          ) : (
            <>
              <span className={styles['text']} title={message.text} data-testid="queued-text">{shownText(message)}</span>
              {message.text !== '' && attachmentNote(message) !== '' && <span className={styles['note']}>{attachmentNote(message)}</span>}
              {message.origin !== 'a2ui' && (
                <button type="button" className={styles['icon']} aria-label="Edit queued message" title="Edit" data-testid="queued-edit" onClick={() => { setProblem(null); setEditing({ id: message.id, draft: message.text }) }}>
                  <Pencil />
                </button>
              )}
              <button type="button" className={styles['icon']} aria-label="Remove queued message" title="Remove" data-testid="queued-remove" onClick={() => void attempt(() => onRemove(message.id))}>
                <X />
              </button>
            </>
          )}
        </div>
      ))}
      {problem !== null && <div className={styles['problem']} role="alert" data-testid="queued-problem">{problem}</div>}
    </div>
  )
}
