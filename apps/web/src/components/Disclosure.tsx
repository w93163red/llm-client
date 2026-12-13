import { LoaderCircle } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { cx } from '../lib/cx.ts'
import { TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, traceIcon, TraceLine, TraceTitle } from './ui/trace.tsx'

export interface DisclosureProps {
  icon: LucideIcon
  title: string
  summary?: ReactNode
  meta?: ReactNode
  counts?: { added: number; removed: number }
  end?: ReactNode
  open: boolean
  onToggle: () => void
  tone?: 'running' | 'stopped' | 'error' | undefined
  expandable: boolean
  testId?: string
  status?: string
  children?: ReactNode
}

const LINE = 'text-[13px] leading-6'

export function Disclosure({ icon: Icon, title, summary, meta, counts, end, open, onToggle, tone, expandable, testId, status, children }: DisclosureProps) {
  const running = tone === 'running'
  const lineStatus = running ? 'running' : tone === 'error' ? 'error' : undefined
  const line = (
    <TraceLine {...(lineStatus === undefined ? {} : { status: lineStatus })} className={cx(LINE, tone === 'stopped' && 'text-(--warn-label)')}>
      {running ? <LoaderCircle data-slot="trace-icon" className={traceIcon('animate-spin motion-reduce:animate-none')} aria-hidden /> : <Icon data-slot="trace-icon" className={traceIcon()} aria-hidden />}
      <TraceTitle title={title} className={cx(summary !== undefined && 'flex-none')}>{title}</TraceTitle>
      {summary !== undefined && (
        <span className={cx('min-w-0 truncate text-muted-foreground/80', tone === 'error' && 'text-destructive', tone === 'stopped' && 'text-(--warn-label)')} data-testid="disclosure-summary">{summary}</span>
      )}
      {meta !== undefined && <span className="flex-none font-mono text-[11px] text-muted-foreground/70 tabular-nums">{meta}</span>}
      {counts !== undefined && (
        <span className="flex-none font-mono text-[11px] tabular-nums">
          <span className="text-(--diff-add-text)">{`+${String(counts.added)}`}</span> <span className="text-(--diff-del-text)">{`−${String(counts.removed)}`}</span>
        </span>
      )}
    </TraceLine>
  )
  const trailing = end !== undefined && <span className="ml-auto flex flex-none items-center gap-0.5 pl-2">{end}</span>
  if (!expandable) {
    return (
      <div className="min-w-0" data-testid={testId} data-status={status}>
        <div className="flex min-h-6 min-w-0 items-center">
          {line}
          {trailing}
        </div>
      </div>
    )
  }
  return (
    <TraceCollapsible open={open} onOpenChange={() => { onToggle() }} data-testid={testId} data-status={status}>
      <div className="flex min-h-6 min-w-0 items-center">
        <TraceCollapsibleTrigger className="min-w-0" aria-description={running ? 'Running' : undefined} data-disclosure-toggle="">
          {line}
        </TraceCollapsibleTrigger>
        {trailing}
      </div>
      {children !== undefined && <TraceCollapsibleContent className="flex flex-col gap-2">{children}</TraceCollapsibleContent>}
    </TraceCollapsible>
  )
}
