import { FileText, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '../lib/utils.ts'
import { Badge } from './ui/badge.tsx'
import { Button } from './ui/button.tsx'

interface ChipProps {
  label: string
  title?: string
  testId: string
  detail?: ReactNode
  fromLeft?: boolean
  onOpen?: () => void
  removeLabel?: string
  onRemove?: () => void
}

export function Chip({ label, title, testId, detail, fromLeft = false, onOpen, removeLabel, onRemove }: ChipProps) {
  const bodyClass = cn('inline-flex h-full min-w-0 max-w-full items-center gap-1.5 px-2.5 text-left', onRemove !== undefined && 'pr-1')
  const body = (
    <>
      <FileText className="size-3.5 flex-none text-muted-foreground" />
      <span className={cn('min-w-0 truncate', fromLeft && 'text-left [direction:rtl]')}>
        <bdi>{label}</bdi>
      </span>
      {detail}
    </>
  )
  return (
    <Badge variant="outline" className="h-7 min-w-0 max-w-full gap-0 overflow-hidden px-0 text-xs font-normal text-foreground" title={title ?? label} data-testid={testId}>
      {onOpen === undefined ? (
        <span className={bodyClass}>{body}</span>
      ) : (
        <button type="button" className={cn(bodyClass, 'cursor-pointer rounded-2xl outline-none hover:bg-muted focus-visible:bg-muted')} onClick={onOpen}>{body}</button>
      )}
      {onRemove !== undefined && (
        <Button variant="ghost" size="icon-xs" className="mr-0.5 size-5 flex-none rounded-full text-muted-foreground" aria-label={removeLabel ?? `Remove ${label}`} data-testid={`${testId}-remove`} onClick={onRemove}>
          <X />
        </Button>
      )}
    </Badge>
  )
}

export function MentionStrip({ paths, onRemove }: { paths: readonly string[]; onRemove: (path: string) => void }) {
  if (paths.length === 0) return null
  return (
    <div className="flex flex-wrap gap-1.5 px-3 pt-2" data-testid="mention-strip">
      {paths.map((path) => (
        <Chip key={path} testId="mention-chip" label={path} fromLeft removeLabel={`Remove mention of ${path}`} onRemove={() => { onRemove(path) }} />
      ))}
    </div>
  )
}
