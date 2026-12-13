import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { VersionGroup } from '../sessions/branches.ts'
import { Button } from './ui/button.tsx'
import { ButtonGroup } from './ui/button-group.tsx'

export function VersionSwitch({ group, onOpen }: { group: VersionGroup; onOpen: (id: string) => void }) {
  const { siblings, index } = group
  const previous = siblings[index - 1]
  const next = siblings[index + 1]
  return (
    <ButtonGroup className="items-center text-muted-foreground" aria-label="Versions of this message" data-testid="version-switch">
      <Button variant="ghost" size="icon-xs" aria-label="Previous version" title="Previous version" disabled={previous === undefined} onClick={() => { if (previous !== undefined) onOpen(previous.id) }}>
        <ChevronLeft aria-hidden="true" />
      </Button>
      <span className="min-w-7 text-center text-xs tabular-nums" data-testid="version-count">{`${String(index + 1)}/${String(siblings.length)}`}</span>
      <Button variant="ghost" size="icon-xs" aria-label="Next version" title="Next version" disabled={next === undefined} onClick={() => { if (next !== undefined) onOpen(next.id) }}>
        <ChevronRight aria-hidden="true" />
      </Button>
    </ButtonGroup>
  )
}
