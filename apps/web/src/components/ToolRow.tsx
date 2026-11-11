import { Brain, FilePenLine, FileText, Globe, PanelRight, Repeat, Search, SquareTerminal, Trash2, Wrench, FolderInput } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useState } from 'react'
import type { ToolKind } from '@mishu/protocol'
import { diffsOf, isBackgroundShell, isRunning, summarizeTool } from '../conversation/derive.ts'
import type { ToolBlock } from '../conversation/reducer.ts'
import { formatElapsed, secondsBetween } from '../lib/format.ts'
import { Disclosure } from './Disclosure.tsx'
import { DiffCard } from './DiffCard.tsx'
import { IconButton } from './IconButton.tsx'
import styles from './ToolRow.module.css'

const ICONS: Record<ToolKind, LucideIcon> = {
  read: FileText,
  edit: FilePenLine,
  delete: Trash2,
  move: FolderInput,
  search: Search,
  execute: SquareTerminal,
  think: Brain,
  fetch: Globe,
  switch_mode: Repeat,
  other: Wrench,
}

const SHORT_OUTPUT = 24

export interface ToolRowProps {
  tool: ToolBlock
  waitingForApproval: boolean
  now: number
  onOpenShells: () => void
}

export function ToolRow({ tool, waitingForApproval, now, onOpenShells }: ToolRowProps) {
  const diffs = diffsOf(tool)
  const [toggled, setToggled] = useState<boolean | null>(null)
  const open = toggled ?? (diffs.length > 0 && !waitingForApproval)
  const running = isRunning(tool)
  const summary = summarizeTool(tool)
  const shortOutput = tool.output !== '' && tool.output.length <= SHORT_OUTPUT && !tool.output.includes('\n')
  const hasBody = diffs.length > 0 || (tool.output !== '' && !shortOutput)
  const background = isBackgroundShell(tool) && running

  const summaryText =
    summary.kind === 'none' ? undefined : (
      <span className={summary.kind === 'path' ? styles['path'] : summary.kind === 'command' ? styles['command'] : undefined}>
        {summary.text}
        {waitingForApproval ? ', waiting for approval' : ''}
      </span>
    )

  return (
    <Disclosure
      testId="tool-row"
      status={tool.status}
      icon={ICONS[tool.toolKind]}
      title={tool.title === '' ? tool.toolKind : tool.title}
      summary={summaryText ?? (waitingForApproval ? 'waiting for approval' : undefined)}
      {...(shortOutput && diffs.length === 0 ? { meta: tool.output } : {})}
      {...(diffs.length > 0 ? { counts: { added: diffs.reduce((n, d) => n + d.added, 0), removed: diffs.reduce((n, d) => n + d.removed, 0) } } : {})}
      {...(background
        ? {
            end: (
              <>
                <span className={styles['bg']}>{`in background, ${formatElapsed(secondsBetween(tool.startedAt, now))}`}</span>
                <IconButton icon={PanelRight} label="Open in the Shells tab" size="sm" onClick={onOpenShells} />
              </>
            ),
          }
        : {})}
      open={open}
      onToggle={() => { setToggled(!open) }}
      tone={waitingForApproval ? 'stopped' : tool.status === 'failed' ? 'error' : running ? 'running' : undefined}
      expandable={hasBody}
    >
      {diffs.map((diff) => (
        <DiffCard key={diff.path} diff={diff} />
      ))}
      {tool.output !== '' && !shortOutput && <pre className={styles['output']}>{tool.output}</pre>}
    </Disclosure>
  )
}
