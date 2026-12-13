import { MousePointerClick } from 'lucide-react'
import type { ActionLine as ActionLineText } from '@mishu/protocol'
import { traceIcon, TraceLine } from './ui/trace.tsx'

export function ActionLine({ line, anchor }: { line: ActionLineText; anchor: string }) {
  return (
    <TraceLine className="my-3 w-full items-baseline text-xs text-muted-foreground/80" data-testid="a2ui-action-line" data-anchor={anchor}>
      <MousePointerClick data-slot="trace-icon" className={traceIcon('self-center')} />
      <span className="max-w-full flex-none text-muted-foreground wrap-anywhere">{line.headline}</span>
      {line.detail !== '' && <span className="min-w-0 truncate" title={line.detail}>{line.detail}</span>}
    </TraceLine>
  )
}
