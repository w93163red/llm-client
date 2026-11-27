import { useId } from 'react'
import type { Branching } from '../state/useBranching.ts'
import type { Api } from '../api/client.ts'
import { Dialog, dialogStyles as styles } from './Dialog.tsx'
import { RewindDialog } from './RewindDialog.tsx'

export function BranchDialogHost({ api, branching }: { api: Api; branching: Branching }) {
  const { dialog, closeDialog, submit } = branching
  const id = useId()
  if (dialog === null) return null
  if (dialog.kind === 'error') {
    return (
      <Dialog title={dialog.title} titleId={`${id}-title`} testId="branch-error-dialog" busy={false} onClose={closeDialog}>
        <div className={styles['failure']} role="alert" data-testid="dialog-error">{dialog.message}</div>
        <div className={styles['actions']}>
          <button type="button" className={styles['confirm']} data-testid="dialog-confirm" onClick={closeDialog}>Close</button>
        </div>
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
