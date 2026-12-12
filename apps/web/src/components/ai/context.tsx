import { HoverCard, HoverCardContent, HoverCardTrigger } from '../ui/hover-card.tsx'
import { Progress } from '../ui/progress.tsx'
import { cn } from '../../lib/utils.ts'

const RING = 2 * Math.PI * 5.25

export function formatTokens(value: number): string {
  return value >= 1000 ? `${(value / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(value)
}

function Ring({ fraction }: { fraction: number }) {
  return (
    <svg viewBox="0 0 14 14" aria-hidden="true" className="size-3.5">
      <circle cx="7" cy="7" r="5.25" fill="none" stroke="currentColor" strokeOpacity=".25" strokeWidth="1.5" />
      <circle
        cx="7" cy="7" r="5.25" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"
        strokeDasharray={`${(fraction * RING).toFixed(2)} ${RING.toFixed(2)}`} transform="rotate(-90 7 7)"
      />
    </svg>
  )
}

export interface ContextProps {
  readonly used: number
  readonly size: number
  readonly className?: string
}

export function Context({ used, size, className }: ContextProps) {
  const fraction = size === 0 ? 0 : Math.min(1, used / size)
  const percent = Math.round(fraction * 100)
  return (
    <HoverCard>
      <HoverCardTrigger
        delay={10}
        closeDelay={100}
        render={
          <button
            type="button"
            aria-label="Context window used"
            data-testid="context-meter"
            className={cn('inline-flex h-7 shrink-0 items-center gap-1.5 rounded-xl px-2 text-xs whitespace-nowrap text-muted-foreground tabular-nums outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/30', className)}
          />
        }
      >
        <Ring fraction={fraction} />
        <span className="@max-[640px]/composer:sr-only">Context </span>
        {`${String(percent)}%`}
      </HoverCardTrigger>
      <HoverCardContent side="top" align="end" className="flex w-64 flex-col gap-3" data-testid="context-detail">
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className="font-medium">Context</span>
          <span className="text-muted-foreground tabular-nums">{`${formatTokens(used)} / ${formatTokens(size)}`}</span>
        </div>
        <Progress value={percent} aria-label="Context used" />
      </HoverCardContent>
    </HoverCard>
  )
}
