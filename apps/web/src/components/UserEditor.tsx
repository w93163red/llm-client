import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { UserBlock } from '../conversation/reducer.ts'
import { changeCount, filesChange } from '../sessions/branches.ts'
import { useMessageActions } from '../state/message-actions.tsx'
import { useBranchPreview } from '../state/useBranchPreview.ts'
import { FileChangeList } from './FileChanges.tsx'
import { Bubble, BubbleContent } from './ui/bubble.tsx'
import { Button } from './ui/button.tsx'
import { InputGroup, InputGroupTextarea } from './ui/input-group.tsx'

const NOTE = 'text-xs leading-[18px] text-muted-foreground wrap-anywhere'
const LINK = 'h-auto p-0 text-xs text-(--link)'

const failureText = (error: unknown): string => (error instanceof Error && error.message !== '' ? error.message : 'The edit could not be sent.')

function FilesNote({ block, restore }: { block: UserBlock; restore: boolean }) {
  const actions = useMessageActions()
  const [listed, setListed] = useState(false)
  const state = useBranchPreview(actions?.preview ?? (() => Promise.reject(new Error('The files could not be checked.'))), block.id, restore)
  if (!restore) return null
  if (state.status === 'failed') return <div className={NOTE} data-testid="edit-files-note">{state.message}</div>
  if (state.status !== 'ready') return <div className={NOTE} data-testid="edit-files-note">Checking the files</div>
  const { files } = state.preview
  if (files.state === 'unavailable') return <div className={NOTE} data-testid="edit-files-note">{files.why}</div>
  if (files.state === 'unchanged') return <div className={NOTE} data-testid="edit-files-note">No files change</div>
  return (
    <>
      <div className={NOTE} data-testid="edit-files-note">
        {filesChange(changeCount(files.changes))}
        {' '}
        <Button variant="link" size="xs" className={LINK} data-testid="edit-files-toggle" aria-expanded={listed} onClick={() => { setListed(!listed) }}>
          {listed ? 'Hide files' : 'Show files'}
        </Button>
      </div>
      {listed && <FileChangeList changes={files.changes} />}
    </>
  )
}

export function UserEditor({ block }: { block: UserBlock }) {
  const actions = useMessageActions()
  const [text, setText] = useState(block.text)
  const [restore, setRestore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const checkboxId = useId()
  const attached = (block.images?.length ?? 0) + (block.files?.length ?? 0) + (block.mentions?.length ?? 0) > 0
  const canSend = text.trim() !== '' && !busy

  useLayoutEffect(() => {
    const element = field.current
    if (element === null) return
    element.style.height = 'auto'
    element.style.height = `${String(element.scrollHeight)}px`
  }, [text])

  useLayoutEffect(() => {
    const element = field.current
    if (element === null) return
    element.focus({ preventScroll: true })
    element.setSelectionRange(element.value.length, element.value.length)
  }, [])

  if (actions === null) return null

  const send = async () => {
    if (!canSend) return
    setBusy(true)
    setFailure(null)
    try {
      await actions.submitEdit(block.id, text.trim(), restore)
    } catch (error) {
      setFailure(failureText(error))
    } finally {
      setBusy(false)
    }
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (!busy) actions.cancelEdit()
    } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void send()
    }
  }

  return (
    <Bubble variant="muted" align="end" className="w-full max-w-[560px]">
      <BubbleContent className="flex w-full flex-col gap-2 p-1.5" data-testid="user-editor">
        <InputGroup className="rounded-2xl bg-transparent">
          <InputGroupTextarea
            ref={field}
            className="max-h-80 min-h-6 text-sm leading-[22px]"
            aria-label="Edit message"
            data-testid="edit-input"
            rows={1}
            value={text}
            disabled={busy}
            onChange={(event) => { setText(event.target.value) }}
            onKeyDown={onKeyDown}
          />
        </InputGroup>
        {attached && <div className={NOTE} data-testid="edit-attachments-note">The attachments stay with the message.</div>}
        {block.snapshot === true && (
          <div className="flex flex-col gap-1">
            <label htmlFor={checkboxId} className="flex cursor-pointer items-start gap-2 text-xs leading-[18px] text-muted-foreground">
              <input id={checkboxId} className="mt-0.5 flex-none" type="checkbox" data-testid="edit-restore" checked={restore} disabled={busy} onChange={(event) => { setRestore(event.target.checked) }} />
              Also restore the files to before this message
            </label>
            <FilesNote block={block} restore={restore} />
          </div>
        )}
        {failure !== null && <div className="rounded-lg bg-destructive/10 px-2 py-1.5 text-xs leading-[17px] text-destructive wrap-anywhere" role="alert" data-testid="edit-error">{failure}</div>}
        <div className="flex justify-end gap-2 px-1 pb-0.5">
          <Button variant="secondary" size="sm" data-testid="edit-cancel" disabled={busy} onClick={actions.cancelEdit}>Cancel</Button>
          <Button size="sm" data-testid="edit-send" disabled={!canSend} onClick={() => { void send() }}>{busy ? 'Sending' : 'Send'}</Button>
        </div>
      </BubbleContent>
    </Bubble>
  )
}
