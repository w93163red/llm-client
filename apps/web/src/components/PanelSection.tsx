import { Ban, CircleAlert, CircleCheck, CirclePause, LoaderCircle } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '../lib/utils.ts'
import { TraceIcon } from './ui/trace.tsx'

export function PanelSectionHeader({ icon: Icon, title, sub, className }: { icon?: LucideIcon; title: string; sub: string; className?: string }) {
  return (
    <div className={cn('flex items-center gap-2 py-1 pr-1.5 pl-2.5', className)}>
      {Icon !== undefined && <Icon aria-hidden="true" className="size-3.5 flex-none text-muted-foreground" />}
      <div>
        <div className="text-[13px]/6 font-medium">{title}</div>
        <div className="text-xs/4 text-muted-foreground">{sub}</div>
      </div>
    </div>
  )
}

export type LineStatus = 'running' | 'error' | 'pending'

export const lineStatus = (status: LineStatus | undefined): { status?: LineStatus } => (status === undefined ? {} : { status })

export type WorkState = 'running' | 'needs-you' | 'done' | 'failed' | 'stopped'

const STATE_ICON: Record<WorkState, { readonly icon: LucideIcon; readonly label: string; readonly className: string }> = {
  running: { icon: LoaderCircle, label: 'Running', className: 'animate-spin text-(--business) motion-reduce:animate-none' },
  'needs-you': { icon: CirclePause, label: 'Needs you', className: 'text-(--warn)' },
  done: { icon: CircleCheck, label: 'Done', className: 'text-(--success)' },
  failed: { icon: CircleAlert, label: 'Failed', className: 'text-(--error)' },
  stopped: { icon: Ban, label: 'Stopped', className: 'text-(--warn)' },
}

export function StateIcon({ state }: { state: WorkState }) {
  const { icon: Icon, label, className } = STATE_ICON[state]
  return (
    <TraceIcon role="img" aria-label={label} aria-hidden={false}>
      <Icon className={className} />
    </TraceIcon>
  )
}
