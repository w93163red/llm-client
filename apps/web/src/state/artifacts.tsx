import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Block, UiBlock } from '../conversation/reducer.ts'

export interface ArtifactsState {
  readonly blocks: readonly UiBlock[]
  readonly selected: string | null
  readonly inPanel: (block: UiBlock) => boolean
  readonly open: (surfaceId: string) => void
  readonly select: (surfaceId: string) => void
  readonly canMove: boolean
}

export const NO_ARTIFACTS: ArtifactsState = {
  blocks: [],
  selected: null,
  inPanel: (block) => block.placement === 'panel',
  open: () => undefined,
  select: () => undefined,
  canMove: false,
}

const ArtifactsContext = createContext<ArtifactsState>(NO_ARTIFACTS)

export function ArtifactsProvider({ value, children }: { value: ArtifactsState; children: ReactNode }) {
  return <ArtifactsContext value={value}>{children}</ArtifactsContext>
}

export function useArtifacts(): ArtifactsState {
  return useContext(ArtifactsContext)
}

const NONE: readonly string[] = []

type Watch = { sessionId: string | null; syncs: number | null; seen: ReadonlySet<string> }

export interface ArtifactsInput {
  readonly sessionId: string | null
  readonly blocks: readonly Block[]
  readonly synced: boolean
  readonly syncs: number
  readonly reveal: () => void
}

export function useArtifactsState({ sessionId, blocks, synced, syncs, reveal }: ArtifactsInput): ArtifactsState {
  const [moved, setMoved] = useState<Readonly<Record<string, readonly string[]>>>({})
  const [chosen, setChosen] = useState<Readonly<Record<string, string>>>({})
  const watch = useRef<Watch>({ sessionId: null, syncs: null, seen: new Set() })
  const movedHere = sessionId === null ? NONE : (moved[sessionId] ?? NONE)

  const panelBlocks = useMemo(
    () => blocks.filter((block): block is UiBlock => block.type === 'ui' && !block.deleted && (block.placement === 'panel' || movedHere.includes(block.surfaceId))),
    [blocks, movedHere],
  )
  const wanted = sessionId === null ? undefined : chosen[sessionId]
  const selected = panelBlocks.find((block) => block.surfaceId === wanted)?.surfaceId ?? panelBlocks.at(-1)?.surfaceId ?? null

  const choose = useCallback((surfaceId: string) => {
    if (sessionId !== null) setChosen((current) => ({ ...current, [sessionId]: surfaceId }))
  }, [sessionId])

  useEffect(() => {
    if (watch.current.sessionId !== sessionId) watch.current = { sessionId, syncs: null, seen: new Set() }
    const current = watch.current
    if (!synced) {
      watch.current = { ...current, syncs: null }
      return
    }
    const here = panelBlocks.map((block) => block.surfaceId)
    const seen = new Set([...current.seen, ...here])
    if (current.syncs !== syncs) {
      watch.current = { ...current, syncs, seen }
      return
    }
    watch.current = { ...current, seen }
    const newest = panelBlocks.filter((block) => !current.seen.has(block.surfaceId)).at(-1)
    if (newest !== undefined) {
      choose(newest.surfaceId)
      reveal()
    }
  }, [sessionId, synced, syncs, panelBlocks, choose, reveal])

  const open = useCallback((surfaceId: string) => {
    if (sessionId === null) return
    watch.current = { ...watch.current, seen: new Set([...watch.current.seen, surfaceId]) }
    setMoved((current) => ((current[sessionId] ?? NONE).includes(surfaceId) ? current : { ...current, [sessionId]: [...(current[sessionId] ?? NONE), surfaceId] }))
    choose(surfaceId)
    reveal()
  }, [sessionId, choose, reveal])

  const inPanel = useCallback((block: UiBlock) => block.placement === 'panel' || movedHere.includes(block.surfaceId), [movedHere])

  return useMemo(() => ({ blocks: panelBlocks, selected, inPanel, open, select: choose, canMove: sessionId !== null }), [panelBlocks, selected, inPanel, open, choose, sessionId])
}
