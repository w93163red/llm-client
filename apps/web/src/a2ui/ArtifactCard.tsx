import { FileText } from 'lucide-react'
import { useMemo } from 'react'
import type { UiBlock } from '../conversation/reducer.ts'
import { Button } from '../components/ui/button.tsx'
import { Card } from '../components/ui/card.tsx'
import { artifactTitle } from './artifact-title.ts'

export function ArtifactCard({ block, selected, onOpen }: { block: UiBlock; selected: boolean; onOpen: () => void }) {
  const title = useMemo(() => artifactTitle(block.messages), [block.messages])
  return (
    <Card size="sm" className="my-4 min-w-0 max-w-120 flex-row items-center gap-3 rounded-(--r-md) px-3 py-2.5 data-[selected=true]:ring-foreground/30" data-testid="artifact-card" data-surface-id={block.surfaceId} data-selected={selected}>
      <span className="inline-flex size-8 flex-none items-center justify-center rounded-(--r-sm) bg-muted text-muted-foreground"><FileText aria-hidden="true" className="size-4" /></span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm/5 font-medium text-card-foreground" data-testid="artifact-card-title">{title}</span>
        <span className="text-xs/4 text-muted-foreground">Interactive document</span>
      </span>
      <Button size="sm" className="rounded-(--r-sm) font-medium" data-testid="artifact-open" aria-label={`Open ${title} in the side panel`} onClick={onOpen}>Open</Button>
    </Card>
  )
}
