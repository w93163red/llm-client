import { ArrowRight } from 'lucide-react'
import type { CommsMessage, SessionView, TeamNode } from '@mishu/protocol'
import { formatClock, formatElapsed } from '../lib/format.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import { useSurfaceMenus } from '../state/session-menus.tsx'
import { callerOf, taskElapsedSeconds, taskState, taskSummary, tasksOf, teamOf } from '../sessions/comms.ts'
import type { TaskState } from '../sessions/comms.ts'
import type { DotKind } from '../sessions/dots.ts'
import { AgentTile } from './AgentTile.tsx'
import { StateDot } from './StateDot.tsx'
import styles from './CommsViews.module.css'

export interface CommsContext {
  readonly sessionId: string
  readonly sessions: readonly SessionView[]
  readonly teams: readonly TeamNode[]
  readonly messages: readonly CommsMessage[]
}

export const TASK_DOT: Record<TaskState, DotKind> = { running: 'ongoing', 'needs-you': 'warn', done: 'idle', failed: 'error' }
export const TASK_LABEL: Record<TaskState, string> = { running: 'running', 'needs-you': 'needs you', done: 'done', failed: 'failed' }

export const sessionHref = (id: string) => `#/sessions/${encodeURIComponent(id)}`

export function TasksView({ comms, now }: { comms: CommsContext; now: number }) {
  const team = teamOf(comms.teams, comms.sessionId)
  const tasks = team === null ? [] : tasksOf(team)
  const { onSession } = useSurfaceMenus()
  return (
    <div className={styles['body']} data-testid="tasks-view">
      <div className={styles['sec']}>
        <div>
          <div className={styles['secTitle']}>Delegated work in this team</div>
          <div className={styles['secSub']}>{taskSummary(tasks)}</div>
        </div>
      </div>
      {tasks.map((task) => {
        const state = taskState(task.status)
        const caller = team === null ? undefined : callerOf(team, task.id)
        const seconds = taskElapsedSeconds(task, now)
        return (
          <a key={task.id} className={styles['task']} href={sessionHref(task.id)} data-testid="task-row" data-session-id={task.id} data-state={state} onContextMenu={(event) => { const session = comms.sessions.find((candidate) => candidate.id === task.id); if (session !== undefined) onSession(event, session) }}>
            <span className={styles['t1']}>
              <StateDot kind={TASK_DOT[state]} />
              <span className={styles['title']}>{task.title}</span>
              {task.via !== undefined && <span className={styles['via']}>{task.via}</span>}
            </span>
            <span className={styles['t2']}>
              <AgentTile agent={task.agent} size="sm" />
              <span className={styles['grow']}>{`${AGENT_NAMES[task.agent]}, from ${caller?.title ?? 'its caller'}`}</span>
              <span className={styles['state']}>{TASK_LABEL[state]}</span>
              {seconds !== null && <span className={styles['el']}>{formatElapsed(seconds)}</span>}
            </span>
          </a>
        )
      })}
      <div className={styles['note']}>Each handoff or assign starts one session. Open a row to read it; running ones are also listed under Active in the sidebar.</div>
    </div>
  )
}

const STATE_TEXT: Record<CommsMessage['state'], (receiver: string, message: CommsMessage) => string> = {
  queued: (receiver) => `Queued until ${receiver} is idle`,
  blocked: (receiver) => `Held while ${receiver} waits for your approval`,
  held: (receiver) => `Held because you stopped ${receiver}; sent after your next message to it`,
  delivered: (_receiver, message) => `Delivered${message.deliveredAt === undefined ? '' : ` ${formatClock(message.deliveredAt)}`}`,
  failed: (_receiver, message) => `Not delivered: ${message.reason ?? 'the receiver refused it'}`,
}

const GROUPS: readonly { title: string; sub: string; states: readonly CommsMessage['state'][] }[] = [
  { title: 'Waiting', sub: 'Delivered when the receiver is idle, oldest first', states: ['queued', 'blocked', 'held'] },
  { title: 'Delivered', sub: 'Sent to the receiver as a prompt', states: ['delivered'] },
  { title: 'Failed', sub: 'The receiver could not take it', states: ['failed'] },
]

function Party({ id, sessions }: { id: string; sessions: readonly SessionView[] }) {
  const session = sessions.find((candidate) => candidate.id === id)
  if (session === undefined) return <span className={styles['party']}>{id}</span>
  return (
    <a className={styles['party']} href={sessionHref(id)} title={AGENT_NAMES[session.agent]}>
      <AgentTile agent={session.agent} size="sm" />
      <span className={styles['partyName']}>{session.title}</span>
    </a>
  )
}

export function MessagesView({ comms }: { comms: CommsContext }) {
  const receiverName = (message: CommsMessage) => comms.sessions.find((s) => s.id === message.to)?.title ?? message.to
  return (
    <div className={styles['body']} data-testid="messages-view">
      {comms.messages.length === 0 && <div className={styles['note']}>No messages between agents in this session yet.</div>}
      {GROUPS.map((group) => {
        const rows = comms.messages.filter((message) => group.states.includes(message.state))
        if (rows.length === 0) return null
        return (
          <section key={group.title} className={styles['group']}>
            <div className={styles['sec']}>
              <div>
                <div className={styles['secTitle']}>{group.title}</div>
                <div className={styles['secSub']}>{group.sub}</div>
              </div>
            </div>
            {rows.map((message) => (
              <div key={message.id} className={styles['msg']} data-testid="message-row" data-state={message.state}>
                <div className={styles['route']}>
                  <Party id={message.from} sessions={comms.sessions} />
                  <ArrowRight />
                  <Party id={message.to} sessions={comms.sessions} />
                  <span className={styles['when']}>{formatClock(message.createdAt)}</span>
                </div>
                <div className={styles['text']}>{message.text}</div>
                <div className={styles['st']} data-testid="message-state">{STATE_TEXT[message.state](receiverName(message), message)}</div>
              </div>
            ))}
          </section>
        )
      })}
    </div>
  )
}
