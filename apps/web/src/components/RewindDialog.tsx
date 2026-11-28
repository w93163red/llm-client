import { useId, useState } from 'react'
import type { BranchPreviewResponse, SessionView } from '@mishu/protocol'
import { changeCount, CONTEXT_SENTENCE, FILES_LIMITS, NO_SNAPSHOT } from '../sessions/branches.ts'
import { useBranchPreview } from '../state/useBranchPreview.ts'
import { Dialog, dialogStyles as styles } from './Dialog.tsx'
import { FileChangeList } from './FileChanges.tsx'
import local from './RewindDialog.module.css'

export interface RewindDialogProps {
  readonly mode: 'rewind' | 'retry'
  readonly session: SessionView
  readonly userId: string
  readonly snapshot: boolean
  readonly initial?: BranchPreviewResponse | undefined
  readonly load: (userId: string) => Promise<BranchPreviewResponse>
  readonly onSubmit: (files: 'keep' | 'restore') => Promise<void>
  readonly onCancel: () => void
}

const COPY = {
  rewind: { title: 'Rewind to before this message', confirm: 'Rewind', fallback: 'The session could not be rewound.' },
  retry: { title: 'Retry the last reply', confirm: 'Retry', fallback: 'The reply could not be retried.' },
} as const

export function RewindDialog({ mode, session, userId, snapshot, initial, load, onSubmit, onCancel }: RewindDialogProps) {
  const id = useId()
  const [choice, setChoice] = useState<'keep' | 'restore'>('keep')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const state = useBranchPreview(load, userId, true, initial)
  const text = COPY[mode]
  const ready = state.status === 'ready' ? state.preview : null
  const importedWhy = session.imported !== undefined && ready?.files.state === 'unavailable' ? ready.files.why : undefined
  const checked = state.status === 'failed' ? state.message : ready === null ? 'Checking the files' : ready.files.state === 'unavailable' ? ready.files.why : undefined
  const filesReason = importedWhy ?? (snapshot ? checked : NO_SNAPSHOT)
  const restoring = choice === 'restore' && filesReason === undefined
  const context = ready === null ? null : CONTEXT_SENTENCE[ready.context]
  const restorable = ready?.files.state === 'restorable' ? ready.files.changes : null

  const submit = async () => {
    setBusy(true)
    setFailure(null)
    try {
      await onSubmit(restoring ? 'restore' : 'keep')
    } catch (error) {
      setFailure(error instanceof Error && error.message !== '' ? error.message : text.fallback)
      setBusy(false)
    }
  }

  const radios = [
    { value: 'keep', label: 'Conversation only', reason: undefined },
    { value: 'restore', label: 'Conversation and files', reason: filesReason },
  ] as const
  const effective = restoring ? 'restore' : 'keep'

  return (
    <Dialog title={text.title} titleId={`${id}-title`} testId="rewind-dialog" busy={busy} onClose={onCancel}>
      <p className={styles['sub']}>{`A new session branches from "${session.title}". The original session stays as it is.`}</p>
      <fieldset className={local['choices']} disabled={busy}>
        <legend className={local['legend']}>{mode === 'retry' ? 'What to bring back' : 'What to rewind'}</legend>
        {radios.map((radio) => (
          <label key={radio.value} className={local['choice']} data-disabled={radio.reason !== undefined} title={radio.reason}>
            <input
              type="radio"
              name={`${id}-files`}
              data-testid={`rewind-${radio.value}`}
              value={radio.value}
              checked={effective === radio.value}
              disabled={radio.reason !== undefined}
              onChange={() => { setChoice(radio.value) }}
            />
            <span>
              {radio.label}
              {radio.reason !== undefined && <span className={local['reason']} data-testid={`rewind-${radio.value}-reason`}>{radio.reason}</span>}
            </span>
          </label>
        ))}
      </fieldset>
      <p className={styles['sub']} data-testid="rewind-context">{state.status === 'failed' ? state.message : (context ?? (ready === null ? 'Checking how the agent remembers' : ''))}</p>
      {restoring && ready?.files.state === 'unchanged' && <p className={styles['sub']} data-testid="rewind-no-files">No files change.</p>}
      {restoring && restorable !== null && (
        <>
          <div className={local['count']} data-testid="rewind-count">{`${String(changeCount(restorable))} ${changeCount(restorable) === 1 ? 'file' : 'files'} will change`}</div>
          <FileChangeList changes={restorable} />
        </>
      )}
      {restoring && <p className={styles['sub']} data-testid="rewind-limits">{FILES_LIMITS}</p>}
      {failure !== null && <div className={styles['failure']} role="alert" data-testid="dialog-error">{failure}</div>}
      <div className={styles['actions']}>
        <button type="button" className={styles['cancel']} data-testid="dialog-cancel" disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="button" className={styles['confirm']} data-testid="dialog-confirm" disabled={busy} onClick={() => { void submit() }}>
          {busy ? 'Working' : text.confirm}
        </button>
      </div>
    </Dialog>
  )
}
