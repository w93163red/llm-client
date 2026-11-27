import { useEffect, useRef, useState } from 'react'
import type { BranchPreviewResponse } from '@mishu/protocol'

export type PreviewState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly preview: BranchPreviewResponse }
  | { readonly status: 'failed'; readonly message: string }

export function useBranchPreview(load: (userId: string) => Promise<BranchPreviewResponse>, userId: string, enabled: boolean, initial?: BranchPreviewResponse): PreviewState {
  const [state, setState] = useState<PreviewState>(initial === undefined ? { status: 'idle' } : { status: 'ready', preview: initial })
  const started = useRef(initial !== undefined)
  useEffect(() => {
    if (!enabled || started.current) return
    started.current = true
    setState({ status: 'loading' })
    load(userId).then(
      (preview) => { setState({ status: 'ready', preview }) },
      (error: unknown) => { setState({ status: 'failed', message: error instanceof Error && error.message !== '' ? error.message : 'The files could not be checked.' }) },
    )
  }, [enabled, load, userId])
  return state
}
