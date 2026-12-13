import { Check, Copy, Pencil, RotateCcw, Undo2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { UserBlock } from '../conversation/reducer.ts'
import type { RetryPoint } from '../sessions/branches.ts'
import { useMessageActions } from '../state/message-actions.tsx'
import type { MessageActions } from '../state/message-actions.tsx'
import { Button } from './ui/button.tsx'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip.tsx'

const BAR = 'inline-flex items-center gap-0.5 opacity-0 transition-opacity [[data-bar-host]:hover_&]:opacity-100 [[data-bar-host]:focus-within_&]:opacity-100 max-[640px]:opacity-100 [@media(hover:none)]:opacity-100'

interface BarButtonProps {
  readonly testId: string
  readonly label: string
  readonly icon: LucideIcon
  readonly reason?: string | undefined
  readonly onClick: () => void
}

function BarButton({ testId, label, icon: Icon, reason, onClick }: BarButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            className="text-muted-foreground aria-disabled:cursor-not-allowed aria-disabled:opacity-45 aria-disabled:hover:bg-transparent"
            data-testid={testId}
            aria-label={label}
            aria-disabled={reason !== undefined}
            {...(reason === undefined ? {} : { title: reason })}
            onClick={() => { if (reason === undefined) onClick() }}
          />
        }
      >
        <Icon aria-hidden="true" />
      </TooltipTrigger>
      <TooltipContent>{reason ?? label}</TooltipContent>
    </Tooltip>
  )
}

function CopyButton({ text, actions }: { text: string; actions: MessageActions }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return undefined
    const timer = setTimeout(() => { setCopied(false) }, 1200)
    return () => { clearTimeout(timer) }
  }, [copied])
  return (
    <BarButton
      testId="msg-copy"
      label={copied ? 'Copied' : 'Copy message'}
      icon={copied ? Check : Copy}
      onClick={() => {
        actions.copy(text)
        setCopied(true)
      }}
    />
  )
}

export function UserBar({ block }: { block: UserBlock }) {
  const actions = useMessageActions()
  if (actions === null) return null
  return (
    <span className={BAR} data-testid="user-bar">
      <CopyButton text={block.text} actions={actions} />
      <BarButton testId="msg-edit" label="Edit message" icon={Pencil} reason={actions.blocked} onClick={() => { actions.startEdit(block.id) }} />
      <BarButton testId="msg-rewind" label="Rewind to before this message" icon={Undo2} reason={actions.blocked} onClick={() => { actions.rewind({ id: block.id, snapshot: block.snapshot === true }) }} />
    </span>
  )
}

export function ReplyBar({ text, point }: { text: string; point: RetryPoint }) {
  const actions = useMessageActions()
  if (actions === null) return null
  return (
    <span className={BAR} data-testid="reply-bar">
      <BarButton testId="msg-retry" label="Retry" icon={RotateCcw} reason={actions.blocked} onClick={() => { actions.retry(point) }} />
      <CopyButton text={text} actions={actions} />
    </span>
  )
}
