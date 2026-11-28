import { BookOpen, FileText, GitCompare, Files, ListChecks, MessagesSquare, Sigma, SquareTerminal, Workflow } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useState } from 'react'
import type { ReactNode } from 'react'
import type { AgentId, TeamNode } from '@mishu/protocol'
import type { AgentWork } from '../conversation/agent-work.ts'
import { backgroundShells, changedFiles, diffsOf, isRunning, summarizeTool, tools, touchedPaths } from '../conversation/derive.ts'
import type { Block, ToolBlock } from '../conversation/reducer.ts'
import { formatElapsed, secondsBetween } from '../lib/format.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import { delegatedBy, membersOf, tasksOf, teamOf, waitingCount } from '../sessions/comms.ts'
import { AgentTile } from './AgentTile.tsx'
import { AgentWorkView, workCount } from './AgentWorkView.tsx'
import { MessagesView, TasksView } from './CommsViews.tsx'
import type { CommsContext } from './CommsViews.tsx'
import { DiffCard } from './DiffCard.tsx'
import { LatexPanel } from './LatexPanel.tsx'
import { MarkdownPanel } from './MarkdownPanel.tsx'
import { PdfPanel } from './PdfPanel.tsx'
import { StateDot } from './StateDot.tsx'
import styles from './PanelViews.module.css'

export interface PanelContext {
  sessionId: string
  blocks: readonly Block[]
  agent: AgentId
  now: number
  comms: CommsContext
  work: AgentWork
  onJump: (anchor: string) => void
  onOpenSubagent: (id: string) => void
}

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

function ShellRow({ shell, agent, now }: { shell: ToolBlock; agent: AgentId; now: number }) {
  const running = isRunning(shell)
  const [toggled, setToggled] = useState<boolean | null>(null)
  const open = toggled ?? running
  const summary = summarizeTool(shell)
  const command = summary.kind === 'none' ? shell.title : summary.text
  return (
    <div data-testid="shell-row">
      <button type="button" className={styles['shRow']} title={command} aria-expanded={open} onClick={() => { setToggled(!open) }}>
        <StateDot kind={running ? 'ongoing' : shell.status === 'failed' ? 'error' : 'done'} />
        <span className={styles['cmd']}>{command}</span>
        {!running && <span className={shell.status === 'failed' ? styles['tagDanger'] : styles['tagSuccess']}>{shell.status === 'failed' ? 'failed' : 'done'}</span>}
        <span className={styles['el']}>{shellElapsed(shell, now)}</span>
      </button>
      {open && (
        <>
          <div className={styles['shMeta']}>
            <AgentTile agent={agent} size="sm" />
            {`Started by ${AGENT_NAMES[agent]}`}
          </div>
          {shell.output !== '' && <pre className={styles['shOut']}>{shell.output}</pre>}
        </>
      )}
    </div>
  )
}

function ShellsView({ blocks, agent, now }: PanelContext) {
  const shells = backgroundShells(blocks)
  const running = shells.filter(isRunning).length
  return (
    <div className={styles['body']} data-testid="shells-view">
      <div className={styles['sec']}>
        <span className={styles['secIcon']}><SquareTerminal /></span>
        <div>
          <div className={styles['secTitle']}>Shells in this session</div>
          <div className={styles['secSub']}>{`${String(running)} running, ${String(shells.length - running)} exited`}</div>
        </div>
      </div>
      {shells.map((shell) => (
        <ShellRow key={shell.toolCallId} shell={shell} agent={agent} now={now} />
      ))}
      <div className={styles['note']}>Commands an agent sends to the background land here.</div>
    </div>
  )
}

function ReviewView({ blocks }: PanelContext) {
  const files = changedFiles(blocks)
  const diffs = tools(blocks).flatMap(diffsOf)
  return (
    <div className={styles['body']} data-testid="review-view">
      <div className={styles['sec']}>
        <span className={styles['secIcon']}><GitCompare /></span>
        <div>
          <div className={styles['secTitle']}>Changes in this session</div>
          <div className={styles['secSub']}>{files.length === 0 ? 'No edits yet' : `${String(files.length)} ${files.length === 1 ? 'file' : 'files'} changed`}</div>
        </div>
      </div>
      {diffs.map((diff, index) => (
        <DiffCard key={`${diff.path}-${String(index)}`} diff={diff} />
      ))}
    </div>
  )
}

function FilesView({ blocks }: PanelContext) {
  const paths = touchedPaths(blocks)
  return (
    <div className={styles['body']} data-testid="files-view">
      <div className={styles['sec']}>
        <span className={styles['secIcon']}><Files /></span>
        <div>
          <div className={styles['secTitle']}>Files the agent touched</div>
          <div className={styles['secSub']}>{paths.length === 0 ? 'None yet' : `${String(paths.length)} ${paths.length === 1 ? 'file' : 'files'}`}</div>
        </div>
      </div>
      {paths.map((path) => (
        <div key={path} className={styles['file']} title={path}>
          <FileText />
          <span className={styles['cmd']}>{path}</span>
        </div>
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

export const hasWork = (context: PanelContext): boolean => context.work.tasks !== null || context.work.subagents.length > 0 || delegatedOf(context).length > 0

export const PANEL_VIEWS: Readonly<Record<string, PanelView>> = {
  'core/agents': {
    icon: Workflow,
    visible: hasWork,
    count: (context) => workCount(context.work, delegatedOf(context)),
    View: (context) => <AgentWorkView work={context.work} delegated={delegatedOf(context)} now={context.now} onJump={context.onJump} onOpenSubagent={context.onOpenSubagent} />,
  },
  'core/shells': { icon: SquareTerminal, count: ({ blocks }) => backgroundShells(blocks).length, View: ShellsView },
  'core/review': { icon: GitCompare, count: ({ blocks }) => changedFiles(blocks).length, View: ReviewView },
  'core/files': { icon: Files, count: () => null, View: FilesView },
  'writing/pdf': { icon: BookOpen, count: () => null, View: ({ sessionId }) => <PdfPanel sessionId={sessionId} /> },
  'writing/markdown': { icon: FileText, count: () => null, View: ({ sessionId }) => <MarkdownPanel key={sessionId} sessionId={sessionId} /> },
  'writing/latex': { icon: Sigma, count: () => null, View: ({ sessionId }) => <LatexPanel sessionId={sessionId} /> },
  'agent-comms/tasks': {
    icon: ListChecks,
    visible: inATeam,
    count: ({ comms }) => {
      const team = teamOf(comms.teams, comms.sessionId)
      return team === null ? null : tasksOf(team).length
    },
    View: ({ comms, now }) => <TasksView comms={comms} now={now} />,
  },
  'agent-comms/messages': {
    icon: MessagesSquare,
    visible: inATeam,
    count: ({ comms }) => waitingCount(comms.messages),
    View: ({ comms }) => <MessagesView comms={comms} />,
  },
}
