import { artifactTitle } from './artifact-title.ts'
import { SurfaceBody } from './SurfaceBody.tsx'
import type { UiBlock } from '../conversation/reducer.ts'
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs.tsx'

export interface ArtifactViewProps {
  readonly sessionId: string
  readonly blocks: readonly UiBlock[]
  readonly selected: string | null
  readonly onSelect: (surfaceId: string) => void
}

export function ArtifactView({ sessionId, blocks, selected, onSelect }: ArtifactViewProps) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-testid="artifact-view">
      {blocks.length > 1 && (
        <Tabs value={selected ?? ''} onValueChange={(surfaceId: string) => { onSelect(surfaceId) }} className="flex-none border-b">
          <TabsList aria-label="Documents in this session" className="h-auto w-full justify-start gap-1 overflow-x-auto bg-transparent px-3 py-2 [scrollbar-width:none]">
            {blocks.map((block) => (
              <TabsTrigger key={block.surfaceId} value={block.surfaceId} className="h-[26px] max-w-55 flex-none truncate rounded-(--r-sm) px-2.5 text-xs data-active:bg-accent data-active:text-foreground dark:data-active:border-transparent dark:data-active:bg-accent" data-testid={`artifact-switch-${block.surfaceId}`}>
                {artifactTitle(block.messages)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      )}
      {blocks.map((block) => (
        <div key={`${block.surfaceId}-${String(block.since)}`} className="min-h-0 min-w-0 flex-1 overflow-y-auto px-4 pt-1 pb-6" hidden={block.surfaceId !== selected} data-testid="artifact-page" data-surface-id={block.surfaceId}>
          <SurfaceBody block={block} sessionId={sessionId} kind="artifact" />
        </div>
      ))}
    </div>
  )
}
