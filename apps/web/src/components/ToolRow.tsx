import { Brain, FilePenLine, FileText, FileSearch, Globe, PanelRight, Repeat, Search, Send, SquareTerminal, Trash2, Wrench, FolderInput } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Suspense } from 'react'
import type { AgentId, ToolKind } from '@mishu/protocol'
import { diffsOf, isBackgroundShell, isRunning, markdownPathOf, pdfPathOf, summarizeTool } from '../conversation/derive.ts'
import type { ToolBlock } from '../conversation/reducer.ts'
import { formatElapsed, secondsBetween } from '../lib/format.ts'
import { lazyNamed } from '../lib/lazyNamed.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import { delegationOf } from '../sessions/comms.ts'
import { useClock } from '../state/clock.ts'
import { useOpenState } from '../state/disclosure.tsx'
import { useWritingUi } from '../state/writing.tsx'
import { describeExit } from '../terminal/exit.ts'
import { AgentTile } from './AgentTile.tsx'
import { Disclosure } from './Disclosure.tsx'
import { DiffCard } from './DiffCard.tsx'
import { IconButton } from './IconButton.tsx'
import styles from './ToolRow.module.css'

const ToolTerminal = lazyNamed(() => import('./ToolTerminal.tsx'), 'ToolTerminal')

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

export interface ChildLink {
  readonly id: string
  readonly title: string
  readonly agent: AgentId
}

function delegationTitle(via: 'handoff' | 'assign', agent: unknown): string {
  const name = typeof agent === 'string' && Object.hasOwn(AGENT_NAMES, agent) ? AGENT_NAMES[agent as AgentId] : String(agent)
  return `${via === 'handoff' ? 'Handoff' : 'Assign'} to ${name}`
}

export interface ToolRowProps {
  tool: ToolBlock
  child?: ChildLink | undefined
  waitingForApproval: boolean
  onOpenShells: () => void
}

export function ToolRow({ tool, child, waitingForApproval, onOpenShells }: ToolRowProps) {
  const diffs = diffsOf(tool)
  const terminal = tool.terminal
  const hasTerminal = terminal !== null && terminal.data !== ''
  const [open, setOpen] = useOpenState(`tool:${tool.toolCallId}`, diffs.length > 0 && !waitingForApproval)
  const running = isRunning(tool)
  const summary = summarizeTool(tool)
  const shortOutput = !hasTerminal && tool.output !== '' && tool.output.length <= SHORT_OUTPUT && !tool.output.includes('\n')
  const hasBody = diffs.length > 0 || hasTerminal || (tool.output !== '' && !shortOutput)
  const meta = shortOutput && diffs.length === 0 ? tool.output : terminal?.exit ? describeExit(terminal.exit, 'short') : undefined
  const background = isBackgroundShell(tool) && running
  const delegation = delegationOf(tool)
  const agentArg = (tool.rawInput as { agent?: unknown } | null)?.agent
  const pdf = pdfPathOf(tool)
  const markdown = markdownPathOf(tool)
  const { openPdf, openMarkdown } = useWritingUi()

  const summaryText =
    delegation !== null
      ? delegation.prompt
      : summary.kind === 'none' ? undefined : (
      <span className={summary.kind === 'path' ? styles['path'] : summary.kind === 'command' ? styles['command'] : undefined}>
        {summary.text}
        {waitingForApproval ? ', waiting for approval' : ''}
      </span>
    )

  return (
    <Disclosure
      testId="tool-row"
      status={tool.status}
      icon={delegation === null ? ICONS[tool.toolKind] : Send}
      title={delegation !== null ? delegationTitle(delegation.via, agentArg) : tool.title === '' ? tool.toolKind : tool.title}
      summary={summaryText ?? (waitingForApproval ? 'waiting for approval' : undefined)}
      {...(meta === undefined ? {} : { meta })}
      {...(diffs.length > 0 ? { counts: { added: diffs.reduce((n, d) => n + d.added, 0), removed: diffs.reduce((n, d) => n + d.removed, 0) } } : {})}
      {...(child !== undefined
        ? {
            end: (
              <a className={styles['child']} href={`#/sessions/${encodeURIComponent(child.id)}`} title={`Open ${child.title}`} data-testid="child-link" data-session-id={child.id}>
                <AgentTile agent={child.agent} size="sm" />
                Open session
              </a>
            ),
          }
        : background
        ? {
            end: (
              <>
                <span className={styles['bg']}><BackgroundElapsed since={tool.startedAt} /></span>
                <IconButton icon={PanelRight} label="Show shells in Work" size="sm" onClick={onOpenShells} />
              </>
            ),
          }
        : pdf !== null
        ? { end: <IconButton icon={FileSearch} label={`Open ${pdf} in Preview`} size="sm" onClick={() => { openPdf(pdf) }} /> }
        : markdown !== null
        ? { end: <IconButton icon={FileSearch} label={`Open ${markdown} in Preview`} size="sm" onClick={() => { openMarkdown(markdown) }} /> }
        : {})}
      open={open}
      onToggle={() => { setOpen(!open) }}
      tone={waitingForApproval ? 'stopped' : tool.status === 'failed' ? 'error' : running ? 'running' : undefined}
      expandable={hasBody}
    >
      {diffs.map((diff) => (
        <DiffCard key={diff.path} diff={diff} />
      ))}
      {hasTerminal && (
        <Suspense fallback={null}>
          <ToolTerminal data={terminal.data} />
        </Suspense>
      )}
      {!hasTerminal && tool.output !== '' && !shortOutput && <pre className={styles['output']}>{tool.output}</pre>}
    </Disclosure>
  )
}

function BackgroundElapsed({ since }: { since: string }) {
  const now = useClock()
  return `in background, ${formatElapsed(secondsBetween(since, now))}`
}
