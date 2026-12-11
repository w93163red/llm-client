import { PanelRight } from 'lucide-react'
import type { UiBlock } from '../conversation/reducer.ts'
import { useArtifacts } from '../state/artifacts.tsx'
import { ArtifactCard } from './ArtifactCard.tsx'
import { SurfaceBody } from './SurfaceBody.tsx'
import styles from './UiSurface.module.css'

export function UiSurface({ block, sessionId }: { block: UiBlock; sessionId: string | undefined }) {
  const artifacts = useArtifacts()
  if (block.deleted) return null
  if (artifacts.inPanel(block)) return <ArtifactCard block={block} selected={artifacts.selected === block.surfaceId} onOpen={() => { artifacts.open(block.surfaceId) }} />
  const toolbar = artifacts.canMove && (
    <button type="button" className={styles['move']} data-testid="a2ui-open-in-panel" onClick={() => { artifacts.open(block.surfaceId) }}>
      <PanelRight aria-hidden="true" />
      Open in side panel
    </button>
  )
  return <SurfaceBody block={block} sessionId={sessionId} kind="a2ui" toolbar={toolbar === false ? undefined : toolbar} />
}
