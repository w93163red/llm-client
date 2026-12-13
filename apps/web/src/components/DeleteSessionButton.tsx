import { Trash2 } from 'lucide-react'
import type { SessionView } from '@mishu/protocol'
import { cn } from '../lib/utils.ts'
import { deleteBlocker } from '../sessions/remove.ts'
import { Button } from './ui/button.tsx'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip.tsx'

export interface DeleteSessionButtonProps {
  session: SessionView
  onDelete: (session: SessionView) => void
  className?: string | undefined
}

export function DeleteSessionButton({ session, onDelete, className }: DeleteSessionButtonProps) {
  const blocker = deleteBlocker(session)
  const label = `Delete ${session.title}`
  return (
    <Tooltip>
      <TooltipTrigger render={<span className={cn('inline-flex flex-none', className)} tabIndex={blocker === null ? undefined : 0} />}>
        <Button
          variant="ghost"
          size="icon-xs"
          className="rounded-(--r-sm) text-muted-foreground hover:text-destructive [&_svg:not([class*=size-])]:size-3.5"
          aria-label={label}
          data-testid="delete-session"
          {...(blocker === null ? {} : { 'data-reason': blocker })}
          disabled={blocker !== null}
          onClick={() => { onDelete(session) }}
        >
          <Trash2 />
        </Button>
      </TooltipTrigger>
      <TooltipContent className="pointer-events-none">{blocker ?? label}</TooltipContent>
    </Tooltip>
  )
}
