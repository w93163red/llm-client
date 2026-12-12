import { PanelRight } from 'lucide-react'
import type { UiBlock } from '../conversation/reducer.ts'
import { useArtifacts } from '../state/artifacts.tsx'
import { Button } from '../components/ui/button.tsx'
import { ArtifactCard } from './ArtifactCard.tsx'
import { SurfaceBody } from './SurfaceBody.tsx'

export function UiSurface({ block, sessionId }: { block: UiBlock; sessionId: string | undefined }) {
  const artifacts = useArtifacts()
  if (block.deleted) return null
  if (artifacts.inPanel(block)) return <ArtifactCard block={block} selected={artifacts.selected === block.surfaceId} onOpen={() => { artifacts.open(block.surfaceId) }} />
  const toolbar = artifacts.canMove && (
    <Button variant="ghost" size="xs" className="self-end rounded-(--r-sm) font-normal text-muted-foreground" data-testid="a2ui-open-in-panel" onClick={() => { artifacts.open(block.surfaceId) }}>
      <PanelRight aria-hidden="true" />
      Open in side panel
    </Button>
  )
  return <SurfaceBody block={block} sessionId={sessionId} kind="a2ui" toolbar={toolbar === false ? undefined : toolbar} />
}
