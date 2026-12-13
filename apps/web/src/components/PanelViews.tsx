import { BookOpen, FileText, GitCompare, Files, ListChecks, MessagesSquare, SquareTerminal, Workflow } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { AgentId, TeamNode } from '@mishu/protocol'
import type { AgentWork } from '../conversation/agent-work.ts'
import { backgroundShells, changedFiles, diffsOf, isRunning, summarizeTool, tools } from '../conversation/derive.ts'
import type { Block, ToolBlock } from '../conversation/reducer.ts'
import { formatElapsed, secondsBetween } from '../lib/format.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import { delegatedBy, membersOf, tasksOf, teamOf, waitingCount } from '../sessions/comms.ts'
import { AgentTile } from './AgentTile.tsx'
import { AgentWorkView, workCount } from './AgentWorkView.tsx'
import { MessagesView, TasksView } from './CommsViews.tsx'
import type { CommsContext } from './CommsViews.tsx'
import { DiffCard } from './DiffCard.tsx'
import { ProjectFiles } from './ProjectFiles.tsx'
import { PreviewPanel } from './PreviewPanel.tsx'
import { lineStatus, PanelSectionHeader, StateIcon } from './PanelSection.tsx'
import { ARTIFACT_TAB_KEY, WORK_TAB_KEY } from './slots.tsx'
import type { ArtifactsState } from '../state/artifacts.tsx'
import { Live } from './Live.tsx'
import { Badge } from './ui/badge.tsx'
import { CodeBlock, CodeBlockContent } from './ui/code-block.tsx'
import { TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceLine, TraceTitle } from './ui/trace.tsx'

export interface PanelContext {
  sessionId: string
  blocks: readonly Block[]
  agent: AgentId
  comms: CommsContext
  work: AgentWork
  artifacts: ArtifactsState
  shellFocus: { readonly sessionId: string } | null
  onOpenSubagent: (id: string) => void
}

const ArtifactView = lazy(async () => ({ default: (await import('../a2ui/ArtifactView.tsx')).ArtifactView }))

export interface PanelView {
  icon: LucideIcon
  visible?: (context: PanelContext) => boolean
  count: (context: PanelContext) => number | null
  View: (props: PanelContext) => ReactNode
}

function shellElapsed(shell: ToolBlock, now: number): string {
  if (isRunning(shell)) return formatElapsed(secondsBetween(shell.startedAt, now))
  return formatElapsed(Math.round((shell.durationMs ?? 0) / 1000))
}

function ShellRow({ shell, agent }: { shell: ToolBlock; agent: AgentId }) {
  const running = isRunning(shell)
  const [toggled, setToggled] = useState<boolean | null>(null)
  const open = toggled ?? running
  const summary = summarizeTool(shell)
  const command = summary.kind === 'none' ? shell.title : summary.text
  const failed = shell.status === 'failed'
  return (
    <TraceCollapsible open={open} onOpenChange={setToggled} data-testid="shell-row" className="rounded-xl px-2.5 py-1.5 hover:bg-muted">
      <TraceCollapsibleTrigger title={command} className="w-full">
        <TraceLine {...lineStatus(running ? 'running' : failed ? 'error' : undefined)} className="w-full">
          <StateIcon state={running ? 'running' : failed ? 'failed' : 'done'} />
          <TraceTitle className="flex-1 font-mono text-xs/[18px] text-foreground">{command}</TraceTitle>
          {!running && <Badge variant={failed ? 'destructive' : 'secondary'} className="flex-none font-normal">{failed ? 'failed' : 'done'}</Badge>}
          <Live running={running} text={(now) => shellElapsed(shell, now)} className="text-[11px] whitespace-nowrap text-muted-foreground tabular-nums" />
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="flex flex-col gap-2">
        <span className="flex items-center gap-1.5 text-xs whitespace-nowrap">
          <AgentTile agent={agent} size="sm" />
          {`Started by ${AGENT_NAMES[agent]}`}
        </span>
        {shell.output !== '' && (
          <CodeBlock size="sm">
            <CodeBlockContent wrap className="max-h-64 text-[11px]/[18px]">{shell.output}</CodeBlockContent>
          </CodeBlock>
        )}
      </TraceCollapsibleContent>
    </TraceCollapsible>
  )
}

function ShellsView({ shells, agent, shellFocus }: Pick<PanelContext, 'agent' | 'shellFocus'> & { shells: readonly ToolBlock[] }) {
  const section = useRef<HTMLElement>(null)
  const running = shells.filter(isRunning).length
  useEffect(() => {
    if (shellFocus !== null) section.current?.scrollIntoView({ block: 'start' })
  }, [shellFocus])
  return (
    <section ref={section} className="flex flex-col gap-1" aria-label="Shells" data-testid="shells-view">
      <PanelSectionHeader icon={SquareTerminal} title="Shells" sub={shells.length === 0 ? 'No background shells' : `${String(running)} running, ${String(shells.length - running)} exited`} />
      {shells.map((shell) => (
        <ShellRow key={shell.toolCallId} shell={shell} agent={agent} />
      ))}
    </section>
  )
}

function ReviewView({ blocks }: PanelContext) {
  const files = changedFiles(blocks)
  const diffs = tools(blocks).flatMap(diffsOf)
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1 px-2 pt-2.5 pb-4" data-testid="review-view">
      <PanelSectionHeader icon={GitCompare} title="Changes in this session" sub={files.length === 0 ? 'No edits yet' : `${String(files.length)} ${files.length === 1 ? 'file' : 'files'} changed`} />
      {diffs.map((diff, index) => (
        <DiffCard key={`${diff.path}-${String(index)}`} diff={diff} />
      ))}
    </div>
  )
}

function teamSize({ comms }: PanelContext): number {
  const team = teamOf(comms.teams, comms.sessionId)
  return team === null ? 0 : membersOf(team).length
}

export const inATeam = (context: PanelContext) => teamSize(context) > 1

const delegatedOf = ({ comms }: PanelContext): TeamNode[] => delegatedBy(comms.teams, comms.sessionId)

function WorkView(context: PanelContext) {
  const shells = backgroundShells(context.blocks)
  const delegated = delegatedOf(context)
  const { work, onOpenSubagent } = context
  const hasAgentWork = work.tasks !== null || work.subagents.length > 0 || delegated.length > 0
  return (
    <AgentWorkView work={work} delegated={delegated} onOpenSubagent={onOpenSubagent}>
      {(shells.length > 0 || !hasAgentWork) && <ShellsView shells={shells} agent={context.agent} shellFocus={context.shellFocus} />}
    </AgentWorkView>
  )
}

export const PANEL_VIEWS: Readonly<Record<string, PanelView>> = {
  [WORK_TAB_KEY]: {
    icon: Workflow,
    count: (context) => workCount(context.work, delegatedOf(context)) + backgroundShells(context.blocks).length,
    View: WorkView,
  },
  'core/review': { icon: GitCompare, count: ({ blocks }) => changedFiles(blocks).length, View: ReviewView },
  [ARTIFACT_TAB_KEY]: {
    icon: FileText,
    visible: ({ artifacts }) => artifacts.blocks.length > 0,
    count: ({ artifacts }) => (artifacts.blocks.length > 1 ? artifacts.blocks.length : null),
    View: ({ sessionId, artifacts }) => (
      <Suspense fallback={<div className="flex min-h-0 flex-1 flex-col gap-1 px-2 pt-2.5 pb-4 text-[13px] text-muted-foreground" data-testid="artifact-pending">Loading document</div>}>
        <ArtifactView sessionId={sessionId} blocks={artifacts.blocks} selected={artifacts.selected} onSelect={artifacts.select} />
      </Suspense>
    ),
  },
  'core/files': { icon: Files, count: () => null, View: ({ sessionId }) => <ProjectFiles key={sessionId} sessionId={sessionId} /> },
  'writing/preview': { icon: BookOpen, count: () => null, View: ({ sessionId }) => <PreviewPanel key={sessionId} sessionId={sessionId} /> },
  'agent-comms/tasks': {
    icon: ListChecks,
    visible: inATeam,
    count: ({ comms }) => {
      const team = teamOf(comms.teams, comms.sessionId)
      return team === null ? null : tasksOf(team).length
    },
    View: ({ comms }) => <TasksView comms={comms} />,
  },
  'agent-comms/messages': {
    icon: MessagesSquare,
    visible: inATeam,
    count: ({ comms }) => waitingCount(comms.messages),
    View: ({ comms }) => <MessagesView comms={comms} />,
  },
}
