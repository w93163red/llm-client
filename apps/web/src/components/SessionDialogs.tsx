import { useEffect, useId, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { AgentId, AgentInfo, SessionView } from '@mishu/protocol'
import type { Api } from '../api/client.ts'
import { MESSAGES_TAB, TASKS_TAB } from '../state/useSessionMenus.ts'
import type { SessionMenusState } from '../state/useSessionMenus.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import { Dialog } from './Dialog.tsx'
import { Select } from './Fields.tsx'
import { ImportSessionsDialog } from './ImportSessionsDialog.tsx'
import { DialogDescription, DialogFooter } from './ui/dialog.tsx'
import { Button } from './ui/button.tsx'
import { Field, FieldError, FieldLabel } from './ui/field.tsx'
import { Input } from './ui/input.tsx'
import { Textarea } from './ui/textarea.tsx'

const TEXT_AREA = 'min-h-[140px] resize-y rounded-md text-[13px]/5 md:text-[13px]/5'

const failureText = (error: unknown, fallback: string): string => (error instanceof Error && error.message !== '' ? error.message : fallback)

const sendsOnModifiedEnter = (event: ReactKeyboardEvent, send: () => void): void => {
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
    event.preventDefault()
    send()
  }
}

interface FormProps {
  readonly busy: boolean
  readonly failure: string | null
  readonly confirm: string
  readonly canSubmit: boolean
  readonly onCancel: () => void
  readonly onSubmit: () => void
}

function Actions({ busy, failure, confirm, canSubmit, onCancel, onSubmit }: FormProps) {
  return (
    <>
      {failure !== null && <FieldError data-testid="dialog-error" className="rounded-md bg-destructive/10 px-2.5 py-2 text-xs/[17px]">{failure}</FieldError>}
      <DialogFooter className="mt-1.5">
        <Button variant="outline" data-testid="dialog-cancel" disabled={busy} onClick={onCancel}>Cancel</Button>
        <Button data-testid="dialog-confirm" disabled={busy || !canSubmit} onClick={onSubmit}>
          {busy ? 'Working' : confirm}
        </Button>
      </DialogFooter>
    </>
  )
}

function useSubmit(work: () => Promise<void>, fallback: string) {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const submit = async () => {
    setBusy(true)
    setFailure(null)
    try {
      await work()
    } catch (error) {
      setFailure(failureText(error, fallback))
      setBusy(false)
    }
  }
  return { busy, failure, submit: () => { void submit() } }
}

export interface RenameDialogProps {
  api: Api
  session: SessionView
  onDone: () => void
  onCancel: () => void
}

export function RenameDialog({ api, session, onDone, onCancel }: RenameDialogProps) {
  const [title, setTitle] = useState(session.title)
  const id = useId()
  const trimmed = title.trim()
  const { busy, failure, submit } = useSubmit(async () => {
    await api.renameSession(session.id, trimmed)
    onDone()
  }, 'The session could not be renamed.')
  const canSubmit = trimmed !== '' && trimmed !== session.title
  return (
    <Dialog title="Rename session" titleId={`${id}-title`} testId="rename-dialog" busy={busy} onClose={onCancel}>
      <Field>
        <FieldLabel htmlFor={`${id}-name`} className="text-xs font-medium text-muted-foreground">Name</FieldLabel>
        <Input
          id={`${id}-name`}
          className="rounded-md text-[13px]/5 md:text-[13px]/5"
          data-autofocus
          data-testid="rename-input"
          value={title}
          maxLength={200}
          onChange={(event) => { setTitle(event.target.value) }}
          onFocus={(event) => { event.target.select() }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && canSubmit && !busy) {
              event.preventDefault()
              submit()
            }
          }}
        />
      </Field>
      <Actions busy={busy} failure={failure} confirm="Rename" canSubmit={canSubmit} onCancel={onCancel} onSubmit={submit} />
    </Dialog>
  )
}

export interface AskAgentDialogProps {
  api: Api
  from: SessionView
  prompt: string
  onDone: () => void
  onCancel: () => void
}

export function AskAgentDialog({ api, from, prompt: initial, onDone, onCancel }: AskAgentDialogProps) {
  const [agents, setAgents] = useState<readonly AgentInfo[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [agent, setAgent] = useState<AgentId | ''>('')
  const [prompt, setPrompt] = useState(initial)
  const id = useId()
  useEffect(() => {
    let live = true
    api.listAgents().then(
      (all) => {
        if (!live) return
        const installed = all.filter((candidate) => candidate.installed)
        setAgents(installed)
        setAgent((installed.find((candidate) => candidate.id !== from.agent) ?? installed[0])?.id ?? '')
      },
      (error: unknown) => {
        if (!live) return
        setAgents([])
        setLoadError(failureText(error, 'The agents could not be loaded.'))
      },
    )
    return () => { live = false }
  }, [api, from.agent])
  const { busy, failure, submit } = useSubmit(async () => {
    if (agent === '') return
    await api.askAgent(from.id, { agent, prompt })
    onDone()
  }, 'The sub-session could not be started.')
  const canSubmit = agent !== '' && prompt.trim() !== ''
  return (
    <Dialog title="Ask another agent" titleId={`${id}-title`} testId="ask-dialog" busy={busy} onClose={onCancel}>
      <DialogDescription className="text-xs/[17px] [overflow-wrap:anywhere]">{`Starts a sub-session of "${from.title}". Its final answer comes back to that session as a message.`}</DialogDescription>
      <Field>
        <FieldLabel htmlFor={`${id}-agent`} className="text-xs font-medium text-muted-foreground">Agent</FieldLabel>
        <Select id={`${id}-agent`} className="w-full" data-testid="ask-agent" value={agent} disabled={agents === null || agents.length === 0} onChange={(event) => { setAgent(event.target.value as AgentId) }}>
          {(agents ?? []).map((candidate) => (
            <option key={candidate.id} value={candidate.id}>{AGENT_NAMES[candidate.id]}</option>
          ))}
        </Select>
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-prompt`} className="text-xs font-medium text-muted-foreground">Prompt</FieldLabel>
        <Textarea
          id={`${id}-prompt`}
          className={TEXT_AREA}
          data-autofocus
          data-testid="ask-prompt"
          value={prompt}
          onChange={(event) => { setPrompt(event.target.value) }}
          onFocus={(event) => { event.target.setSelectionRange(event.target.value.length, event.target.value.length) }}
          onKeyDown={(event) => { if (canSubmit && !busy) sendsOnModifiedEnter(event, submit) }}
        />
      </Field>
      <Actions busy={busy} failure={failure ?? loadError} confirm="Start" canSubmit={canSubmit} onCancel={onCancel} onSubmit={submit} />
    </Dialog>
  )
}

export interface SendMessageDialogProps {
  api: Api
  from: SessionView
  to: readonly SessionView[]
  text: string
  onDone: () => void
  onCancel: () => void
}

export function SendMessageDialog({ api, from, to, text: initial, onDone, onCancel }: SendMessageDialogProps) {
  const [target, setTarget] = useState(to[0]?.id ?? '')
  const [text, setText] = useState(initial === '' ? '' : `${initial}\n\n`)
  const id = useId()
  const { busy, failure, submit } = useSubmit(async () => {
    await api.sendCommsMessage(from.id, target, text.trim())
    onDone()
  }, 'The message could not be sent.')
  const canSubmit = target !== '' && text.trim() !== ''
  return (
    <Dialog title="Send message" titleId={`${id}-title`} testId="message-dialog" busy={busy} onClose={onCancel}>
      <DialogDescription className="text-xs/[17px] [overflow-wrap:anywhere]">{`Sent from "${from.title}". It is delivered as a prompt when the receiver is idle.`}</DialogDescription>
      <Field>
        <FieldLabel htmlFor={`${id}-to`} className="text-xs font-medium text-muted-foreground">To</FieldLabel>
        <Select id={`${id}-to`} className="w-full" data-testid="message-to" value={target} onChange={(event) => { setTarget(event.target.value) }}>
          {to.map((candidate) => (
            <option key={candidate.id} value={candidate.id}>{`${candidate.title} (${AGENT_NAMES[candidate.agent]})`}</option>
          ))}
        </Select>
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-message`} className="text-xs font-medium text-muted-foreground">Message</FieldLabel>
        <Textarea
          id={`${id}-message`}
          className={TEXT_AREA}
          data-autofocus
          data-testid="message-text"
          value={text}
          onChange={(event) => { setText(event.target.value) }}
          onFocus={(event) => { event.target.setSelectionRange(event.target.value.length, event.target.value.length) }}
          onKeyDown={(event) => { if (canSubmit && !busy) sendsOnModifiedEnter(event, submit) }}
        />
      </Field>
      <Actions busy={busy} failure={failure} confirm="Send" canSubmit={canSubmit} onCancel={onCancel} onSubmit={submit} />
    </Dialog>
  )
}

export function CopyFailedDialog({ text, onClose }: { text: string; onClose: () => void }) {
  const id = useId()
  return (
    <Dialog title="Copy failed" titleId={`${id}-title`} testId="copy-failed-dialog" busy={false} onClose={onClose}>
      <DialogDescription className="text-xs/[17px] [overflow-wrap:anywhere]">The browser did not let Mishu write to the clipboard. The text is selected below, so you can copy it yourself.</DialogDescription>
      <Textarea className={TEXT_AREA} aria-label="Text to copy" data-autofocus data-testid="copy-failed-text" readOnly value={text} onFocus={(event) => { event.target.select() }} />
      <DialogFooter className="mt-1.5">
        <Button data-testid="dialog-confirm" onClick={onClose}>Close</Button>
      </DialogFooter>
    </Dialog>
  )
}

export function SessionDialogHost({ api, talk }: { api: Api; talk: SessionMenusState }) {
  const { dialog } = talk
  if (dialog === null) return null
  switch (dialog.kind) {
    case 'rename':
      return <RenameDialog api={api} session={dialog.session} onDone={talk.renamed} onCancel={talk.closeDialog} />
    case 'ask':
      return <AskAgentDialog api={api} from={dialog.from} prompt={dialog.prompt} onDone={() => { talk.talked(dialog.from, TASKS_TAB) }} onCancel={talk.closeDialog} />
    case 'message':
      return <SendMessageDialog api={api} from={dialog.from} to={dialog.to} text={dialog.text} onDone={() => { talk.talked(dialog.from, MESSAGES_TAB) }} onCancel={talk.closeDialog} />
    case 'import':
      return <ImportSessionsDialog api={api} cwd={dialog.cwd} initialAgent={dialog.agent} onOpen={talk.imported} onClose={talk.closeDialog} />
    case 'copy-failed':
      return <CopyFailedDialog text={dialog.text} onClose={talk.closeDialog} />
  }
}
