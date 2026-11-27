import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { UserBlock } from '../conversation/reducer.ts'
import { changeCount, filesChange } from '../sessions/branches.ts'
import { useMessageActions } from '../state/message-actions.tsx'
import { useBranchPreview } from '../state/useBranchPreview.ts'
import { FileChangeList } from './FileChanges.tsx'
import styles from './UserEditor.module.css'

const failureText = (error: unknown): string => (error instanceof Error && error.message !== '' ? error.message : 'The edit could not be sent.')

function FilesNote({ block, restore }: { block: UserBlock; restore: boolean }) {
  const actions = useMessageActions()
  const [listed, setListed] = useState(false)
  const state = useBranchPreview(actions?.preview ?? (() => Promise.reject(new Error('The files could not be checked.'))), block.id, restore)
  if (!restore) return null
  if (state.status === 'failed') return <div className={styles['note']} data-testid="edit-files-note">{state.message}</div>
  if (state.status !== 'ready') return <div className={styles['note']} data-testid="edit-files-note">Checking the files</div>
  const { files } = state.preview
  if (files.state === 'unavailable') return <div className={styles['note']} data-testid="edit-files-note">{files.why}</div>
  if (files.state === 'unchanged') return <div className={styles['note']} data-testid="edit-files-note">No files change</div>
  return (
    <>
      <div className={styles['note']} data-testid="edit-files-note">
        {filesChange(changeCount(files.changes))}
        {' '}
        <button type="button" className={styles['link']} data-testid="edit-files-toggle" aria-expanded={listed} onClick={() => { setListed(!listed) }}>
          {listed ? 'Hide files' : 'Show files'}
        </button>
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
    <div className={styles['editor']} data-testid="user-editor">
      <textarea
        ref={field}
        className={styles['field']}
        aria-label="Edit message"
        data-testid="edit-input"
        rows={1}
        value={text}
        disabled={busy}
        onChange={(event) => { setText(event.target.value) }}
        onKeyDown={onKeyDown}
      />
      {attached && <div className={styles['note']} data-testid="edit-attachments-note">The attachments stay with the message.</div>}
      {block.snapshot === true && (
        <div className={styles['files']}>
          <label htmlFor={checkboxId} className={styles['check']}>
            <input id={checkboxId} type="checkbox" data-testid="edit-restore" checked={restore} disabled={busy} onChange={(event) => { setRestore(event.target.checked) }} />
            Also restore the files to before this message
          </label>
          <FilesNote block={block} restore={restore} />
        </div>
      )}
      {failure !== null && <div className={styles['failure']} role="alert" data-testid="edit-error">{failure}</div>}
      <div className={styles['actions']}>
        <button type="button" className={styles['cancel']} data-testid="edit-cancel" disabled={busy} onClick={actions.cancelEdit}>Cancel</button>
        <button type="button" className={styles['send']} data-testid="edit-send" disabled={!canSend} onClick={() => { void send() }}>{busy ? 'Sending' : 'Send'}</button>
      </div>
    </div>
  )
}
