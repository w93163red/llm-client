import { useCallback, useMemo, useState } from 'react'
import type { BranchPreviewResponse, BranchRequest, SessionView } from '@mishu/protocol'
import type { Api } from '../api/client.ts'
import { branchBlockedReason, changeCount } from '../sessions/branches.ts'
import type { RetryPoint } from '../sessions/branches.ts'
import { setDraft } from './draft.ts'
import type { MessageActions } from './message-actions.tsx'

export type BranchDialogState =
  | { readonly kind: 'rewind'; readonly session: SessionView; readonly userId: string; readonly snapshot: boolean }
  | { readonly kind: 'retry'; readonly session: SessionView; readonly userId: string; readonly preview: BranchPreviewResponse }
  | { readonly kind: 'error'; readonly title: string; readonly message: string }

export interface BranchMenuActions {
  readonly edit: (userId: string) => void
  readonly rewind: (user: { readonly id: string; readonly snapshot: boolean }) => void
  readonly retry: (point: RetryPoint) => void
}

export interface BranchingOptions {
  readonly api: Api
  readonly sessions: readonly SessionView[]
  readonly selected: SessionView | null
  readonly select: (id: string) => void
  readonly refresh: () => Promise<void>
}

export interface Branching {
  readonly actions: Omit<MessageActions, 'copy'> | null
  readonly menu: BranchMenuActions
  readonly dialog: BranchDialogState | null
  readonly closeDialog: () => void
  readonly submit: (session: SessionView, request: BranchRequest) => Promise<void>
}

const failureText = (error: unknown, fallback: string): string => (error instanceof Error && error.message !== '' ? error.message : fallback)

export function useBranching({ api, sessions, selected, select, refresh }: BranchingOptions): Branching {
  const [editing, setEditing] = useState<{ readonly sessionId: string; readonly userId: string } | null>(null)
  const [dialog, setDialog] = useState<BranchDialogState | null>(null)
  const closeDialog = useCallback(() => { setDialog(null) }, [])

  const submit = useCallback(async (session: SessionView, request: BranchRequest) => {
    const response = await api.branch(session.id, request)
    if (response.draft !== undefined) setDraft(response.session.id, response.draft)
    await refresh()
    setEditing(null)
    setDialog(null)
    select(response.session.id)
  }, [api, refresh, select])

  const startEdit = useCallback((userId: string) => {
    if (selected !== null) setEditing({ sessionId: selected.id, userId })
  }, [selected])

  const rewind = useCallback((user: { readonly id: string; readonly snapshot: boolean }) => {
    if (selected !== null) setDialog({ kind: 'rewind', session: selected, userId: user.id, snapshot: user.snapshot })
  }, [selected])

  const retryFrom = useCallback(async (point: RetryPoint) => {
    if (selected === null) return
    const preview = point.snapshot ? await api.branchPreview(selected.id, point.userId).catch(() => null) : null
    if (preview?.files.state === 'restorable' && changeCount(preview.files.changes) > 0) {
      setDialog({ kind: 'retry', session: selected, userId: point.userId, preview })
      return
    }
    try {
      await submit(selected, { userId: point.userId, action: 'retry', files: 'keep' })
    } catch (error) {
      setDialog({ kind: 'error', title: 'Retry failed', message: failureText(error, 'The reply could not be retried.') })
    }
  }, [api, selected, submit])
  const retry = useCallback((point: RetryPoint) => { void retryFrom(point) }, [retryFrom])

  const actions = useMemo<Omit<MessageActions, 'copy'> | null>(
    () =>
      selected === null
        ? null
        : {
            session: selected,
            sessions,
            blocked: branchBlockedReason(selected),
            editing: editing?.sessionId === selected.id ? editing.userId : null,
            startEdit,
            cancelEdit: () => { setEditing(null) },
            submitEdit: (userId, text, restoreFiles) => submit(selected, { userId, action: 'edit', text, files: restoreFiles ? 'restore' : 'keep' }),
            rewind,
            retry,
            open: select,
            preview: (userId) => api.branchPreview(selected.id, userId),
            undoFiles: async () => {
              await api.undoBranchFiles(selected.id)
              await refresh()
            },
          },
    [api, selected, sessions, editing, startEdit, rewind, retry, submit, select, refresh],
  )

  const menu = useMemo<BranchMenuActions>(() => ({ edit: startEdit, rewind, retry }), [startEdit, rewind, retry])
  return { actions, menu, dialog, closeDialog, submit }
}
