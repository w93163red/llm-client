import { useId } from 'react'
import type { Branching } from '../state/useBranching.ts'
import type { Api } from '../api/client.ts'
import { Dialog } from './Dialog.tsx'
import { RewindDialog } from './RewindDialog.tsx'
import { Button } from './ui/button.tsx'
import { DialogFooter } from './ui/dialog.tsx'
import { FieldError } from './ui/field.tsx'

export function BranchDialogHost({ api, branching }: { api: Api; branching: Branching }) {
  const { dialog, closeDialog, submit } = branching
  const id = useId()
  if (dialog === null) return null
  if (dialog.kind === 'error') {
    return (
      <Dialog alert title={dialog.title} titleId={`${id}-title`} testId="branch-error-dialog" busy={false} onClose={closeDialog}>
        <FieldError data-testid="dialog-error" className="rounded-md bg-destructive/10 px-2.5 py-2 text-xs/[17px]">{dialog.message}</FieldError>
        <DialogFooter className="mt-1.5">
          <Button data-testid="dialog-confirm" onClick={closeDialog}>Close</Button>
        </DialogFooter>
      </Dialog>
    )
  }
  const load = (userId: string) => api.branchPreview(dialog.session.id, userId)
  const { session, userId } = dialog
  return (
    <RewindDialog
      key={`${dialog.kind}-${userId}`}
      mode={dialog.kind}
      session={session}
      userId={userId}
      snapshot={dialog.kind === 'retry' ? true : dialog.snapshot}
      initial={dialog.kind === 'retry' ? dialog.preview : undefined}
      load={load}
      onSubmit={(files) => submit(session, { userId, action: dialog.kind === 'retry' ? 'retry' : 'rewind', files })}
      onCancel={closeDialog}
    />
  )
}
