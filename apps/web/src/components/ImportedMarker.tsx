import type { ImportedBlock } from '../conversation/reducer.ts'
import { formatAgo, secondsBetween } from '../lib/format.ts'
import { useClock } from '../state/clock.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import { Marker, MarkerContent } from './ui/marker.tsx'

export const IMPORTED_FILES_NOTE = 'Files changed before this point cannot be restored. You can still rewind the conversation to any earlier message.'

export function importedSentence(block: ImportedBlock, now: number): string {
  const earlier = `${String(block.messages)} earlier ${block.messages === 1 ? 'turn' : 'turns'}`
  const lead = `Imported from ${AGENT_NAMES[block.agent]}: ${earlier}`
  return block.lastActivity === undefined ? `${lead}.` : `${lead}, last active ${formatAgo(secondsBetween(block.lastActivity, now))}.`
}

export function ImportedMarker({ block }: { block: ImportedBlock }) {
  const now = useClock(60_000)
  return (
    <div className="mt-6 mb-1 flex flex-col items-center gap-0.5 text-center text-xs text-muted-foreground" data-testid="imported-marker">
      <Marker variant="separator" className="text-xs">
        <MarkerContent className="max-w-[70%] wrap-anywhere" title={block.lastActivity === undefined ? undefined : new Date(block.lastActivity).toLocaleString()} data-testid="imported-summary">{importedSentence(block, now)}</MarkerContent>
      </Marker>
      <div className="max-w-full wrap-anywhere" data-testid="imported-files-note">{IMPORTED_FILES_NOTE}</div>
    </div>
  )
}
