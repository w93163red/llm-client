import { useState } from 'react'
import type { BranchBlock } from '../conversation/reducer.ts'
import { CONTEXT_MARKER } from '../sessions/branches.ts'
import { useMessageActions } from '../state/message-actions.tsx'
import styles from './BranchMarker.module.css'

export function BranchMarker({ block }: { block: BranchBlock }) {
  const actions = useMessageActions()
  const [undone, setUndone] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const source = actions?.sessions.find((session) => session.id === block.from)
  const context = CONTEXT_MARKER[block.context]
  const canUndo = actions !== null && actions.session.branch?.undoSnapshot !== undefined && block.filesRestored && !undone

  const undo = async () => {
    if (actions === null) return
    setBusy(true)
    setFailure(null)
    try {
      await actions.undoFiles()
      setUndone(true)
    } catch (error) {
      setFailure(error instanceof Error && error.message !== '' ? error.message : 'The files could not be put back.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={styles['marker']} data-testid="branch-marker">
      <div className={styles['rule']}>
        <span>
          {'Branched from '}
          {source === undefined || actions === null ? (
            <>
              <bdi>{block.fromTitle}</bdi>
              {source === undefined && actions !== null && <span data-testid="branch-source-deleted">{' (deleted)'}</span>}
            </>
          ) : (
            <a
              href={`#/sessions/${encodeURIComponent(source.id)}`}
              className={styles['link']}
              data-testid="branch-source-link"
              onClick={(event) => {
                event.preventDefault()
                actions.open(source.id)
              }}
            >
              <bdi>{source.title}</bdi>
            </a>
          )}
        </span>
      </div>
      {context !== null && <div className={styles['line']} data-testid="branch-context">{context}</div>}
      {block.filesRestored && (
        <div className={styles['line']} data-testid="branch-files">
          {undone ? 'Files are back as they were' : 'Files were restored to before this message'}
          {canUndo && (
            <>
              {' '}
              <button type="button" className={styles['undo']} data-testid="branch-undo-files" disabled={busy} onClick={() => { void undo() }}>
                Undo file restore
              </button>
            </>
          )}
        </div>
      )}
      {failure !== null && <div className={styles['failure']} role="alert" data-testid="branch-undo-error">{failure}</div>}
      {block.notice !== undefined && <div className={styles['line']} data-testid="branch-notice">{block.notice}</div>}
    </div>
  )
}
