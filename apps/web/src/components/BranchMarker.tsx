import { useState } from 'react'
import type { BranchBlock } from '../conversation/reducer.ts'
import { CONTEXT_MARKER } from '../sessions/branches.ts'
import { useMessageActions } from '../state/message-actions.tsx'
import { Button } from './ui/button.tsx'
import { Marker, MarkerContent } from './ui/marker.tsx'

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
    <div className="mt-6 mb-1 flex flex-col items-center gap-0.5 text-center text-xs text-muted-foreground" data-testid="branch-marker">
      <Marker variant="separator" className="text-xs">
        <MarkerContent className="max-w-[70%] wrap-anywhere">
          {'Branched from '}
          {source === undefined || actions === null ? (
            <>
              <bdi>{block.fromTitle}</bdi>
              {source === undefined && actions !== null && <span data-testid="branch-source-deleted">{' (deleted)'}</span>}
            </>
          ) : (
            <a
              href={`#/sessions/${encodeURIComponent(source.id)}`}
              className="text-(--link) no-underline hover:underline"
              data-testid="branch-source-link"
              onClick={(event) => {
                event.preventDefault()
                actions.open(source.id)
              }}
            >
              <bdi>{source.title}</bdi>
            </a>
          )}
        </MarkerContent>
      </Marker>
      {context !== null && <div className="max-w-full wrap-anywhere" data-testid="branch-context">{context}</div>}
      {block.filesRestored && (
        <div className="max-w-full wrap-anywhere" data-testid="branch-files">
          {undone ? 'Files are back as they were' : 'Files were restored to before this message'}
          {canUndo && (
            <>
              {' '}
              <Button variant="link" size="xs" className="h-auto p-0 text-xs text-(--link)" data-testid="branch-undo-files" disabled={busy} onClick={() => { void undo() }}>
                Undo file restore
              </Button>
            </>
          )}
        </div>
      )}
      {failure !== null && <div className="text-destructive" role="alert" data-testid="branch-undo-error">{failure}</div>}
      {block.notice !== undefined && <div className="max-w-full wrap-anywhere" data-testid="branch-notice">{block.notice}</div>}
    </div>
  )
}
