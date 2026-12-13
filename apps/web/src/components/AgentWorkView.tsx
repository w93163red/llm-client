import { Circle, CircleCheck, ListChecks, LoaderCircle, Network, Workflow, Ban } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import type { TeamNode } from '@mishu/protocol'
import { openTasks, runningSubagents } from '../conversation/agent-work.ts'
import type { AgentWork, SubagentEntry, SubagentState, TaskStatus } from '../conversation/agent-work.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import { isLiveTask, taskElapsedText, taskState } from '../sessions/comms.ts'
import { cn } from '../lib/utils.ts'
import { MathText } from './MathText.tsx'
import { sessionHref, TASK_LABEL } from './CommsViews.tsx'
import { lineStatus, PanelSectionHeader, StateIcon } from './PanelSection.tsx'
import { stepsText } from './subagent-format.ts'
import { SubagentElapsed } from './SubagentElapsed.tsx'
import { Live } from './Live.tsx'
import { Badge } from './ui/badge.tsx'
import { Trace, TraceDescription, traceIcon, TraceLine, TraceTitle } from './ui/trace.tsx'

const TASK_ICON: Record<TaskStatus, { readonly icon: LucideIcon; readonly className: string }> = {
  pending: { icon: Circle, className: '' },
  in_progress: { icon: LoaderCircle, className: 'animate-spin text-(--business) motion-reduce:animate-none' },
  completed: { icon: CircleCheck, className: 'text-(--success)' },
  stopped: { icon: Ban, className: 'text-(--warn)' },
}
const TASK_TEXT: Record<TaskStatus, string> = { pending: 'Pending', in_progress: 'In progress', completed: 'Done', stopped: 'Stopped' }
const ROW = 'flex w-full min-w-0 flex-col gap-1 rounded-xl px-2.5 py-2 text-left text-foreground no-underline outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30'
const WRAP = 'overflow-visible! text-clip! whitespace-normal! [overflow-wrap:anywhere]'

export interface AgentWorkViewProps {
  readonly work: AgentWork
  readonly delegated: readonly TeamNode[]
  readonly onOpenSubagent: (id: string) => void
  readonly children?: ReactNode
}

function tasksSummary(work: AgentWork): string {
  const tasks = work.tasks ?? []
  const done = tasks.filter((task) => task.status === 'completed').length
  const stopped = tasks.filter((task) => task.status === 'stopped').length
  return `${String(done)} of ${String(tasks.length)} done${stopped > 0 ? `, ${String(stopped)} stopped` : ''}`
}

function subagentsSummary(subagents: readonly SubagentEntry[]): string {
  const count = (state: SubagentState) => subagents.filter((subagent) => subagent.state === state).length
  const parts = [[count('running'), 'running'], [count('failed'), 'failed'], [count('stopped'), 'stopped'], [count('done'), 'done']] as const
  return parts.filter(([n]) => n > 0).map(([n, label]) => `${String(n)} ${label}`).join(', ')
}

function Section({ icon, title, sub, children }: { icon: LucideIcon; title: string; sub: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-0.5">
      <PanelSectionHeader icon={icon} title={title} sub={sub} />
      {children}
    </section>
  )
}

function SubagentRow({ subagent, onOpenSubagent }: { subagent: SubagentEntry; onOpenSubagent: AgentWorkViewProps['onOpenSubagent'] }) {
  const meta = [subagent.steps > 0 ? stepsText(subagent.steps) : '', subagent.tokens === null ? '' : `${String(Math.round(subagent.tokens / 100) / 10)}k tokens`].filter((part) => part !== '').join(', ')
  return (
    <button type="button" className={cn(ROW, 'cursor-pointer')} data-testid="subagent-row" data-subagent-id={subagent.id} data-state={subagent.state} data-background={subagent.background} title="Open the subagent session" onClick={() => { onOpenSubagent(subagent.id) }}>
      <TraceLine className="w-full" {...lineStatus(subagent.state === 'running' ? 'running' : subagent.state === 'failed' ? 'error' : undefined)}>
        <StateIcon state={subagent.state} />
        <Badge variant="secondary" className="max-w-24 flex-none truncate font-normal">{subagent.label}</Badge>
        <TraceTitle className="flex-1 text-foreground">{subagent.description}</TraceTitle>
        <TraceDescription className="text-xs" data-testid="subagent-state">{subagent.state}</TraceDescription>
        <SubagentElapsed subagent={subagent} className="text-xs whitespace-nowrap text-muted-foreground tabular-nums" />
      </TraceLine>
      {(subagent.background || meta !== '') && (
        <span className="flex min-w-0 items-center gap-2 pl-6 text-xs/[18px] text-muted-foreground">
          {subagent.background && <Badge variant="outline" className="flex-none font-normal">background</Badge>}
          <span className="min-w-0 flex-1 truncate">{meta}</span>
        </span>
      )}
      {subagent.report !== null && <span className="ml-2 line-clamp-2 border-l pl-4 text-xs/[17px] [overflow-wrap:anywhere] text-muted-foreground">{subagent.report}</span>}
    </button>
  )
}

function DelegatedRow({ node }: { node: TeamNode }) {
  const state = taskState(node.status)
  return (
    <a className={ROW} href={sessionHref(node.id)} data-testid="delegated-row" data-state={state} data-session-id={node.id}>
      <TraceLine className="w-full">
        <StateIcon state={state} />
        <TraceTitle className="flex-1 text-foreground">{node.title}</TraceTitle>
        {node.via !== undefined && <Badge variant="secondary" className="flex-none font-normal">{node.via}</Badge>}
      </TraceLine>
      <span className="flex min-w-0 items-center gap-2 pl-6 text-xs/[18px] text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">{AGENT_NAMES[node.agent]}</span>
        <span className="whitespace-nowrap">{TASK_LABEL[state]}</span>
        <Live running={isLiveTask(node)} text={(now) => taskElapsedText(node, now)} className="whitespace-nowrap tabular-nums" />
      </span>
    </a>
  )
}

function TaskItem({ task }: { task: NonNullable<AgentWork['tasks']>[number] }) {
  const { icon: Icon, className } = TASK_ICON[task.status]
  return (
    <div role="listitem" className="w-full! rounded-lg px-2.5 py-1 hover:bg-muted" data-testid="task-item" data-status={task.status}>
      <TraceLine className="items-start" {...lineStatus(task.status === 'in_progress' ? 'running' : task.status === 'pending' ? 'pending' : undefined)}>
        <Icon data-slot="trace-icon" role="img" aria-label={TASK_TEXT[task.status]} aria-hidden={false} className={traceIcon(cn('mt-0.5', className))} />
        <TraceTitle className={cn(WRAP, 'text-[13px]/5', task.status === 'completed' && 'text-muted-foreground', task.status === 'stopped' && 'text-muted-foreground line-through', task.status !== 'completed' && task.status !== 'stopped' && 'text-foreground')}>
          <MathText text={task.content} inline />
        </TraceTitle>
      </TraceLine>
    </div>
  )
}

export function AgentWorkView({ work, delegated, onOpenSubagent, children }: AgentWorkViewProps) {
  const subagents = work.subagents.toSorted((a, b) => Number(b.state === 'running') - Number(a.state === 'running'))
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 px-2 pt-2.5 pb-4" data-testid="agent-work-view">
      {work.tasks !== null && (
        <Section icon={ListChecks} title="Task list" sub={tasksSummary(work)}>
          <Trace role="list" className="gap-0.5" data-testid="task-list">
            {work.tasks.map((task) => <TaskItem key={task.index} task={task} />)}
          </Trace>
        </Section>
      )}
      {subagents.length > 0 && (
        <Section icon={Workflow} title="Subagents" sub={subagentsSummary(subagents)}>
          {subagents.map((subagent) => (
            <SubagentRow key={subagent.id} subagent={subagent} onOpenSubagent={onOpenSubagent} />
          ))}
        </Section>
      )}
      {delegated.length > 0 && (
        <Section icon={Network} title="Delegated sessions" sub="Sessions this one started with handoff or assign">
          {delegated.map((node) => (
            <DelegatedRow key={node.id} node={node} />
          ))}
        </Section>
      )}
      {children}
    </div>
  )
}

export function workCount(work: AgentWork, delegated: readonly TeamNode[]): number {
  const running = runningSubagents(work.subagents) + delegated.filter((node) => taskState(node.status) === 'running').length
  return running > 0 ? running : openTasks(work.tasks)
}
