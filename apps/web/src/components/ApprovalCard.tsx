import { ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import type { AgentId, PermissionOptionKind } from '@mishu/protocol'
import type { PendingPermission } from '../chat/types.ts'
import { diffsOf, summarizeTool } from '../conversation/derive.ts'
import type { ToolItem } from '../conversation/items.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import { AgentTile } from './AgentTile.tsx'
import { DiffLines } from './DiffCard.tsx'
import { StateDot } from './StateDot.tsx'
import { Button } from './ui/button.tsx'
import { CodeBlock, CodeBlockContent } from './ui/code-block.tsx'
import { Item, ItemActions, ItemContent, ItemFooter, ItemHeader, ItemTitle } from './ui/item.tsx'

const LABELS: Record<PermissionOptionKind, string> = {
  reject_once: 'Reject',
  reject_always: 'Always reject',
  allow_once: 'Allow once',
  allow_always: 'Always allow',
}

const KIND_ORDER: readonly PermissionOptionKind[] = ['reject_always', 'reject_once', 'allow_once', 'allow_always']
const PREVIEW_LINES = 8

export interface ApprovalCardProps {
  permission: PendingPermission
  tool: ToolItem | undefined
  agent: AgentId
  modeLabel: string | undefined
  onAnswer: (kind: PermissionOptionKind) => Promise<void>
  onStop: () => void
}

function Heading({ title, path }: { title: string; path: string | null }) {
  if (path === null || !title.endsWith(path)) return <>{title}</>
  return (
    <>
      {title.slice(0, -path.length)}
      <span className="font-mono text-[13.5px]">{path}</span>
    </>
  )
}

function optionsOf(permission: PendingPermission, tool: ToolItem | undefined): PendingPermission['options'] {
  const approval = tool?.approval
  return approval?.requestId === permission.requestId ? (approval.descriptor?.options ?? permission.options) : permission.options
}

export function ApprovalCard({ permission, tool, agent, modeLabel, onAnswer, onStop }: ApprovalCardProps) {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const diff = tool === undefined ? undefined : diffsOf(tool)[0]
  const summary = tool === undefined ? null : summarizeTool(tool)
  const choices = optionsOf(permission, tool)
  const options = KIND_ORDER.flatMap((kind) => choices.filter((option) => option.kind === kind))

  const answer = async (kind: PermissionOptionKind) => {
    setBusy(true)
    setFailure(null)
    try {
      await onAnswer(kind)
    } catch {
      setFailure('The answer did not reach the agent. Try again.')
      setBusy(false)
    }
  }

  return (
    <Item variant="outline" size="sm" role="alertdialog" aria-label="Permission request" className="relative z-[1] flex-col items-stretch gap-3 overflow-hidden rounded-2xl border-(--warn-secondary) bg-popover p-0 shadow-lg" data-testid="approval-card" data-request-id={permission.requestId}>
      <ItemHeader className="justify-start gap-2 bg-(--warn-tertiary) px-4 py-2.5 text-[13px] leading-[18px] font-medium text-(--warn-label)">
        <StateDot kind="warn" />
        Waiting for approval
        <span className="ml-auto flex items-center gap-1.5 font-normal text-muted-foreground">
          <AgentTile agent={agent} />
          {AGENT_NAMES[agent]}
        </span>
      </ItemHeader>
      <ItemContent className="gap-0 px-4">
        <ItemTitle className="line-clamp-none w-full text-[15px] leading-6 wrap-anywhere">
          <span>
            <Heading title={permission.title} path={summary?.kind === 'path' ? summary.text : null} />
          </span>
        </ItemTitle>
        {diff !== undefined && (
          <>
            <div className="mt-0.5 font-mono text-[13px] leading-5 text-muted-foreground">
              <span className="text-(--diff-add-text)">{`+${String(diff.added)}`}</span> <span className="text-(--diff-del-text)">{`−${String(diff.removed)}`}</span>
            </div>
            <CodeBlock size="sm" className="mt-2.5">
              <CodeBlockContent className="py-1.5">
                <DiffLines diff={diff} limit={PREVIEW_LINES} />
              </CodeBlockContent>
            </CodeBlock>
          </>
        )}
      </ItemContent>
      {failure !== null && <div className="px-4 text-xs text-destructive" role="alert">{failure}</div>}
      <ItemFooter className="gap-2 px-4 pt-0 pb-3.5">
        <span className="mr-auto flex items-center gap-1.5 text-xs text-muted-foreground">
          {modeLabel !== undefined && (
            <>
              <ShieldCheck className="size-3.5" aria-hidden />
              {`${modeLabel} is on`}
            </>
          )}
        </span>
        <ItemActions className="flex-wrap justify-end">
          <Button variant="outline" size="lg" data-testid="approval-stop" onClick={onStop}>
            Stop
          </Button>
          {options.map((option) => (
            <Button
              key={option.optionId}
              type="button"
              size="lg"
              variant={option.kind === 'allow_always' ? 'default' : 'outline'}
              disabled={busy}
              className={option.kind.startsWith('reject') ? 'hover:bg-destructive/10 hover:text-destructive' : undefined}
              data-testid={`permission-${option.kind}`}
              onClick={() => void answer(option.kind)}
            >
              {LABELS[option.kind]}
            </Button>
          ))}
        </ItemActions>
      </ItemFooter>
    </Item>
  )
}
