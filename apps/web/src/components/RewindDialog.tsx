import { useId, useState } from 'react'
import type { BranchPreviewResponse, SessionView } from '@mishu/protocol'
import { changeCount, CONTEXT_SENTENCE, FILES_LIMITS, NO_SNAPSHOT } from '../sessions/branches.ts'
import { useBranchPreview } from '../state/useBranchPreview.ts'
import { Dialog } from './Dialog.tsx'
import { FileChangeList } from './FileChanges.tsx'
import { Button } from './ui/button.tsx'
import { DialogDescription, DialogFooter } from './ui/dialog.tsx'
import { Field, FieldError, FieldLabel, FieldLegend, FieldSet } from './ui/field.tsx'
import { RadioGroup, RadioGroupItem } from './ui/radio-group.tsx'
import { cn } from '../lib/utils.ts'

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

const SUB = 'text-xs/[17px] text-muted-foreground [overflow-wrap:anywhere]'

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
      <DialogDescription className={SUB}>{`A new session branches from "${session.title}". The original session stays as it is.`}</DialogDescription>
      <FieldSet disabled={busy} className="min-w-0 gap-1.5">
        <FieldLegend variant="label" className="mb-1 text-xs text-muted-foreground">{mode === 'retry' ? 'What to bring back' : 'What to rewind'}</FieldLegend>
        <RadioGroup
          value={effective}
          disabled={busy}
          className="gap-1.5"
          onValueChange={(value) => { setChoice(value === 'restore' ? 'restore' : 'keep') }}
        >
          {radios.map((radio) => (
            <Field key={radio.value} orientation="horizontal" className="items-start gap-2" data-disabled={radio.reason !== undefined}>
              <RadioGroupItem id={`${id}-${radio.value}`} value={radio.value} data-testid={`rewind-${radio.value}`} disabled={radio.reason !== undefined} className="mt-0.5" />
              <FieldLabel htmlFor={`${id}-${radio.value}`} title={radio.reason} className={cn('flex-col items-start gap-0 text-[13px]/5 font-normal', radio.reason !== undefined && 'text-muted-foreground')}>
                {radio.label}
                {radio.reason !== undefined && <span className="block text-xs/[17px] text-muted-foreground [overflow-wrap:anywhere]" data-testid={`rewind-${radio.value}-reason`}>{radio.reason}</span>}
              </FieldLabel>
            </Field>
          ))}
        </RadioGroup>
      </FieldSet>
      <p className={SUB} data-testid="rewind-context">{state.status === 'failed' ? state.message : (context ?? (ready === null ? 'Checking how the agent remembers' : ''))}</p>
      {restoring && ready?.files.state === 'unchanged' && <p className={SUB} data-testid="rewind-no-files">No files change.</p>}
      {restoring && restorable !== null && (
        <>
          <div className="text-xs/[18px] font-medium text-muted-foreground" data-testid="rewind-count">{`${String(changeCount(restorable))} ${changeCount(restorable) === 1 ? 'file' : 'files'} will change`}</div>
          <FileChangeList changes={restorable} />
        </>
      )}
      {restoring && <p className={SUB} data-testid="rewind-limits">{FILES_LIMITS}</p>}
      {failure !== null && <FieldError data-testid="dialog-error" className="rounded-md bg-destructive/10 px-2.5 py-2 text-xs/[17px]">{failure}</FieldError>}
      <DialogFooter className="mt-1.5">
        <Button variant="outline" data-testid="dialog-cancel" disabled={busy} onClick={onCancel}>Cancel</Button>
        <Button data-testid="dialog-confirm" disabled={busy} onClick={() => { void submit() }}>
          {busy ? 'Working' : text.confirm}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
