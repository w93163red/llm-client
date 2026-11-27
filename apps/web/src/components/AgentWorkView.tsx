import { Ban, Circle, CircleCheck, ListChecks, LoaderCircle, Network, Workflow } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import type { TeamNode } from '@mishu/protocol'
import { openTasks, runningSubagents } from '../conversation/agent-work.ts'
import type { AgentWork, SubagentEntry, SubagentState, TaskStatus } from '../conversation/agent-work.ts'
import { formatElapsed, secondsBetween } from '../lib/format.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import { taskElapsedSeconds, taskState } from '../sessions/comms.ts'
import type { DotKind } from '../sessions/dots.ts'
import { MathText } from './MathText.tsx'
import { sessionHref, TASK_DOT, TASK_LABEL } from './CommsViews.tsx'
import { StateDot } from './StateDot.tsx'
import styles from './AgentWorkView.module.css'

const TASK_ICON: Record<TaskStatus, LucideIcon> = { pending: Circle, in_progress: LoaderCircle, completed: CircleCheck, stopped: Ban }
const TASK_TEXT: Record<TaskStatus, string> = { pending: 'Pending', in_progress: 'In progress', completed: 'Done', stopped: 'Stopped' }
const SUBAGENT_DOT: Record<SubagentState, DotKind> = { running: 'ongoing', done: 'idle', failed: 'error', stopped: 'idle' }

export interface AgentWorkViewProps {
  readonly work: AgentWork
  readonly delegated: readonly TeamNode[]
  readonly now: number
  readonly onJump: (anchor: string) => void
}

const plural = (n: number, one: string, many: string) => `${String(n)} ${n === 1 ? one : many}`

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

function elapsedOf(subagent: SubagentEntry, now: number): string {
  if (subagent.state === 'running') return formatElapsed(secondsBetween(subagent.startedAt, now))
  return subagent.durationMs === null ? '' : formatElapsed(Math.round(subagent.durationMs / 1000))
}

function Section({ icon: Icon, title, sub, children }: { icon: LucideIcon; title: string; sub: string; children: ReactNode }) {
  return (
    <section className={styles['group']}>
      <div className={styles['sec']}>
        <span className={styles['secIcon']}><Icon /></span>
        <div>
          <div className={styles['secTitle']}>{title}</div>
          <div className={styles['secSub']}>{sub}</div>
        </div>
      </div>
      {children}
    </section>
  )
}

function SubagentRow({ subagent, now, onJump }: { subagent: SubagentEntry; now: number; onJump: AgentWorkViewProps['onJump'] }) {
  const elapsed = elapsedOf(subagent, now)
  const meta = [subagent.steps > 0 ? plural(subagent.steps, 'step', 'steps') : '', subagent.tokens === null ? '' : `${String(Math.round(subagent.tokens / 100) / 10)}k tokens`].filter((part) => part !== '').join(', ')
  return (
    <button type="button" className={styles['row']} data-testid="subagent-row" data-subagent-id={subagent.id} data-state={subagent.state} data-background={subagent.background} title="Show in the transcript" onClick={() => { onJump(subagent.anchor) }}>
      <span className={styles['t1']}>
        <StateDot kind={SUBAGENT_DOT[subagent.state]} />
        <span className={styles['label']}>{subagent.label}</span>
        <span className={styles['title']}>{subagent.description}</span>
        <span className={styles['state']} data-testid="subagent-state">{subagent.state}</span>
        {elapsed !== '' && <span className={styles['el']}>{elapsed}</span>}
      </span>
      {(subagent.background || meta !== '') && (
        <span className={styles['t2']}>
          {subagent.background && <span className={styles['tag']}>background</span>}
          <span className={styles['grow']}>{meta}</span>
        </span>
      )}
      {subagent.report !== null && <span className={styles['report']}>{subagent.report}</span>}
    </button>
  )
}

function DelegatedRow({ node, now }: { node: TeamNode; now: number }) {
  const state = taskState(node.status)
  const seconds = taskElapsedSeconds(node, now)
  return (
    <a className={styles['row']} href={sessionHref(node.id)} data-testid="delegated-row" data-state={state} data-session-id={node.id}>
      <span className={styles['t1']}>
        <StateDot kind={TASK_DOT[state]} />
        <span className={styles['title']}>{node.title}</span>
        {node.via !== undefined && <span className={styles['tag']}>{node.via}</span>}
      </span>
      <span className={styles['t2']}>
        <span className={styles['grow']}>{AGENT_NAMES[node.agent]}</span>
        <span className={styles['state']}>{TASK_LABEL[state]}</span>
        {seconds !== null && <span className={styles['el']}>{formatElapsed(seconds)}</span>}
      </span>
    </a>
  )
}

export function AgentWorkView({ work, delegated, now, onJump }: AgentWorkViewProps) {
  return (
    <div className={styles['body']} data-testid="agent-work-view">
      {work.tasks !== null && (
        <Section icon={ListChecks} title="Task list" sub={tasksSummary(work)}>
          <ol className={styles['tasks']} data-testid="task-list">
            {work.tasks.map((task) => {
              const Icon = TASK_ICON[task.status]
              return (
                <li key={task.index} className={styles['task']} data-testid="task-item" data-status={task.status}>
                  <span className={styles['taskIcon']} role="img" aria-label={TASK_TEXT[task.status]}><Icon /></span>
                  <span className={styles['taskText']}><MathText text={task.content} inline /></span>
                </li>
              )
            })}
          </ol>
        </Section>
      )}
      {work.subagents.length > 0 && (
        <Section icon={Workflow} title="Subagents" sub={subagentsSummary(work.subagents)}>
          {work.subagents.map((subagent) => (
            <SubagentRow key={subagent.id} subagent={subagent} now={now} onJump={onJump} />
          ))}
        </Section>
      )}
      {delegated.length > 0 && (
        <Section icon={Network} title="Delegated sessions" sub="Sessions this one started with handoff or assign">
          {delegated.map((node) => (
            <DelegatedRow key={node.id} node={node} now={now} />
          ))}
        </Section>
      )}
    </div>
  )
}

export function workCount(work: AgentWork, delegated: readonly TeamNode[]): number {
  const running = runningSubagents(work.subagents) + delegated.filter((node) => taskState(node.status) === 'running').length
  return running > 0 ? running : openTasks(work.tasks)
}
