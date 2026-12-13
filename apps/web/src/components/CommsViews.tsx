import { ArrowRight } from 'lucide-react'
import type { MouseEvent } from 'react'
import type { CommsMessage, SessionView, TeamNode } from '@mishu/protocol'
import { formatClock } from '../lib/format.ts'
import { cn } from '../lib/utils.ts'
import { AGENT_NAMES } from '../sessions/agents.ts'
import { useSurfaceMenus } from '../state/session-menus.tsx'
import { callerOf, isLiveTask, taskElapsedText, taskState, taskSummary, tasksOf, teamOf } from '../sessions/comms.ts'
import type { TaskState } from '../sessions/comms.ts'
import type { DotKind } from '../sessions/dots.ts'
import { AgentTile } from './AgentTile.tsx'
import { StateDot } from './StateDot.tsx'
import { Live } from './Live.tsx'
import { PanelSectionHeader } from './PanelSection.tsx'
import { Badge } from './ui/badge.tsx'
import { Item, ItemContent, ItemDescription, ItemFooter, ItemHeader, ItemMedia, ItemTitle } from './ui/item.tsx'

export interface CommsContext {
  readonly sessionId: string
  readonly sessions: readonly SessionView[]
  readonly teams: readonly TeamNode[]
  readonly messages: readonly CommsMessage[]
}

export const TASK_DOT: Record<TaskState, DotKind> = { running: 'ongoing', 'needs-you': 'warn', done: 'idle', failed: 'error' }
export const TASK_LABEL: Record<TaskState, string> = { running: 'running', 'needs-you': 'needs you', done: 'done', failed: 'failed' }

export const sessionHref = (id: string) => `#/sessions/${encodeURIComponent(id)}`

const BODY = 'flex min-h-0 flex-1 flex-col gap-1 px-2 pt-2.5 pb-4'
const NOTE = 'mx-2.5 mt-2 text-xs/[17px] text-muted-foreground'

export function TasksView({ comms }: { comms: CommsContext }) {
  const team = teamOf(comms.teams, comms.sessionId)
  const tasks = team === null ? [] : tasksOf(team)
  const { onSession } = useSurfaceMenus()
  return (
    <div className={BODY} data-testid="tasks-view">
      <PanelSectionHeader title="Delegated work in this team" sub={taskSummary(tasks)} />
      {tasks.map((task) => {
        const state = taskState(task.status)
        const caller = team === null ? undefined : callerOf(team, task.id)
        return (
          <Item
            key={task.id}
            size="xs"
            render={<a href={sessionHref(task.id)} />}
            className="text-foreground no-underline"
            data-testid="task-row"
            data-session-id={task.id}
            data-state={state}
            onContextMenu={(event: MouseEvent<HTMLElement>) => { const session = comms.sessions.find((candidate) => candidate.id === task.id); if (session !== undefined) onSession(event, session) }}
          >
            <ItemMedia><StateDot kind={TASK_DOT[state]} /></ItemMedia>
            <ItemContent className="min-w-0">
              <ItemTitle className="w-full min-w-0">
                <span className="min-w-0 flex-1 truncate">{task.title}</span>
                {task.via !== undefined && <Badge variant="secondary" className="font-normal">{task.via}</Badge>}
              </ItemTitle>
              <ItemDescription className="flex items-center gap-2 text-xs/[18px]">
                <AgentTile agent={task.agent} size="sm" />
                <span className="min-w-0 flex-1 truncate">{`${AGENT_NAMES[task.agent]}, from ${caller?.title ?? 'its caller'}`}</span>
                <Badge variant={state === 'failed' ? 'destructive' : state === 'needs-you' ? 'secondary' : 'outline'} className="font-normal">{TASK_LABEL[state]}</Badge>
                <Live running={isLiveTask(task)} text={(now) => taskElapsedText(task, now)} className="whitespace-nowrap tabular-nums" />
              </ItemDescription>
            </ItemContent>
          </Item>
        )
      })}
      <div className={NOTE}>Each handoff or assign starts one session. Open a row to read it; running ones are also listed under Active in the sidebar.</div>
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
  if (session === undefined) return <span className="inline-flex min-w-0 items-center gap-1.5">{id}</span>
  return (
    <a className="group/party inline-flex min-w-0 items-center gap-1.5 text-inherit no-underline" href={sessionHref(id)} title={AGENT_NAMES[session.agent]}>
      <AgentTile agent={session.agent} size="sm" />
      <span className="max-w-30 truncate group-hover/party:underline">{session.title}</span>
    </a>
  )
}

const STATE_BADGE: Record<CommsMessage['state'], string> = {
  queued: 'bg-secondary text-secondary-foreground',
  blocked: 'bg-(--warn-tertiary) text-foreground',
  held: 'bg-secondary text-secondary-foreground',
  delivered: 'border-border bg-transparent text-muted-foreground',
  failed: 'bg-destructive/10 text-destructive',
}

export function MessagesView({ comms }: { comms: CommsContext }) {
  const receiverName = (message: CommsMessage) => comms.sessions.find((s) => s.id === message.to)?.title ?? message.to
  return (
    <div className={BODY} data-testid="messages-view">
      {comms.messages.length === 0 && <div className={NOTE}>No messages between agents in this session yet.</div>}
      {GROUPS.map((group) => {
        const rows = comms.messages.filter((message) => group.states.includes(message.state))
        if (rows.length === 0) return null
        return (
          <section key={group.title} className="mb-2 flex flex-col gap-1">
            <PanelSectionHeader title={group.title} sub={group.sub} />
            {rows.map((message) => (
              <Item key={message.id} variant="outline" size="xs" className="flex-col items-stretch gap-1.5" data-testid="message-row" data-state={message.state}>
                <ItemHeader className="justify-start gap-1.5 text-xs/[18px] text-muted-foreground">
                  <Party id={message.from} sessions={comms.sessions} />
                  <ArrowRight aria-hidden="true" className="size-3 flex-none" />
                  <Party id={message.to} sessions={comms.sessions} />
                  <span className="ml-auto tabular-nums">{formatClock(message.createdAt)}</span>
                </ItemHeader>
                <ItemContent>
                  <div className="line-clamp-3 text-[13px]/[18px] [overflow-wrap:anywhere] text-foreground">{message.text}</div>
                </ItemContent>
                <ItemFooter className="justify-start">
                  <Badge variant="outline" className={cn('h-auto min-h-5 border-transparent py-0.5 text-left font-normal whitespace-normal', STATE_BADGE[message.state])} data-testid="message-state">{STATE_TEXT[message.state](receiverName(message), message)}</Badge>
                </ItemFooter>
              </Item>
            ))}
          </section>
        )
      })}
    </div>
  )
}
