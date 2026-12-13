import { ArrowLeft } from 'lucide-react'
import type { PermissionOptionKind, SessionView } from '@mishu/protocol'
import { useMemo } from 'react'
import { deriveAgentWork } from '../conversation/agent-work.ts'
import { subagentSession } from '../conversation/subagent-session.ts'
import { useChatConversation } from '../conversation/use-chat-conversation.ts'
import { useCodexSubagent } from '../state/useCodexSubagent.ts'
import { MessageActionsProvider } from '../state/message-actions.tsx'
import { cn } from '../lib/utils.ts'
import { ApprovalCard } from './ApprovalCard.tsx'
import { sessionHref } from './CommsViews.tsx'
import { StateDot } from './StateDot.tsx'
import { stepsText, SUBAGENT_DOT } from './subagent-format.ts'
import { SubagentElapsed } from './SubagentElapsed.tsx'
import { Transcript } from './Transcript.tsx'
import type { TranscriptJump } from './Transcript.tsx'
import { Badge } from './ui/badge.tsx'
import { buttonVariants } from './ui/button.tsx'
import conversation from './Conversation.module.css'

export interface SubagentSessionProps {
  readonly session: SessionView
  readonly parentTitle: string
  // App still passes the reducer state until U1 removes it; the session reads its own Chat.
  readonly state?: unknown
  readonly subagentId: string
  readonly jump?: TranscriptJump | undefined
  readonly onOpenSubagent: (id: string) => void
  readonly onOpenShells: () => void
  readonly onAnswer: (requestId: string, kind: PermissionOptionKind) => Promise<void>
  readonly onStop: () => void
}

const NOTE = 'rounded-xl bg-muted px-3.5 py-2.5 text-[13px] leading-[18px] text-muted-foreground'
const MISSING = 'flex flex-1 flex-col items-start gap-3 p-4 text-[13px] text-muted-foreground'

function Back({ session, parentTitle }: Pick<SubagentSessionProps, 'session' | 'parentTitle'>) {
  return (
    <a className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'max-w-56 flex-none justify-start font-normal text-muted-foreground')} href={sessionHref(session.id)} title="Back to the parent session" data-testid="subagent-back">
      <ArrowLeft aria-hidden="true" />
      <span className="min-w-0 truncate">{parentTitle}</span>
    </a>
  )
}

export function SubagentSession({ session, parentTitle, subagentId, jump, onOpenSubagent, onOpenShells, onAnswer, onStop }: SubagentSessionProps) {
  const parent = useChatConversation(session.id)
  const { items, turnEnds } = parent
  const work = useMemo(() => deriveAgentWork({ blocks: items, turnEnds }), [items, turnEnds])
  const view = subagentSession(parent, work, subagentId)
  const fromCodex = view?.entry.source === 'codex'
  const { snapshot, retry } = useCodexSubagent(session.id, fromCodex ? subagentId : null, view?.entry.state === 'running')
  if (view === null) {
    return (
      <div className={MISSING} data-testid="subagent-missing">
        <Back session={session} parentTitle={parentTitle} />
        <span>{parent.synced ? 'This subagent is not in the session.' : 'Loading the subagent'}</span>
      </div>
    )
  }
  const { entry } = view
  const transcript = fromCodex ? snapshot?.state : view.state
  const steps = fromCodex ? transcript?.items.filter((item) => item.type === 'tool').length ?? 0 : entry.steps
  const permission = view.state.permissions[0]
  const tool = permission?.toolCallId == null ? undefined : view.state.items.find((item) => item.type === 'tool' && item.toolCallId === permission.toolCallId)
  return (
    <>
      <div className={cn('flex flex-none flex-wrap items-center gap-x-3.5 gap-y-1.5 border-b bg-background px-4 py-2', entry.state === 'failed' && '[&_[data-slot=facts]]:text-destructive', entry.state === 'stopped' && '[&_[data-slot=facts]]:text-(--warn-label)')} data-testid="subagent-header" data-state={entry.state}>
        <Back session={session} parentTitle={parentTitle} />
        <div className="flex min-w-0 flex-[1_1_14em] items-center gap-2">
          <Badge variant="secondary" className="max-w-1/2 min-w-0 flex-none justify-start truncate" data-testid="subagent-label">{entry.label}</Badge>
          <span className="min-w-0 truncate text-sm font-medium" data-testid="subagent-description">{entry.description}</span>
        </div>
        <div className="ml-auto flex flex-none items-center gap-2 text-xs whitespace-nowrap text-muted-foreground" data-slot="facts">
          <StateDot kind={SUBAGENT_DOT[entry.state]} />
          <span data-testid="subagent-header-state">{entry.state}</span>
          {entry.background && <Badge variant="secondary" className="text-[11px]">background</Badge>}
          {steps > 0 && <span>{stepsText(steps)}</span>}
          <SubagentElapsed subagent={entry} className="tabular-nums" />
        </div>
      </div>
      <MessageActionsProvider value={null}>
        {fromCodex && snapshot?.error && (
          <div role="alert" className={NOTE}>{snapshot.error} <button type="button" className="underline" onClick={retry}>Retry</button></div>
        )}
        {transcript == null ? (
          !snapshot?.error && <div className={MISSING} role="status">Loading the Codex thread…</div>
        ) : fromCodex && transcript.items.length === 0 ? (
          <div className={MISSING}>Codex has not recorded any messages or tool calls for this subagent yet.</div>
        ) : <Transcript
          state={transcript}
          sessionId={`${session.id}/subagent/${subagentId}`}
          agent={session.agent}
          subagents={work.subagents}
          onOpenSubagent={onOpenSubagent}
          onOpenShells={onOpenShells}
          jump={jump}
        />}
      </MessageActionsProvider>
      <div className={conversation['foot']}>
        <div className={conversation['fade']} />
        <div className={conversation['inner']}>
          {permission === undefined ? (
            <div className={cn(NOTE, 'text-center')} data-testid="subagent-note">This is the subagent&apos;s own run. Send messages from the parent session.</div>
          ) : (
            <ApprovalCard
              key={permission.requestId}
              permission={permission}
              tool={tool?.type === 'tool' ? tool : undefined}
              agent={session.agent}
              modeLabel={session.agentMode}
              onAnswer={(kind) => onAnswer(permission.requestId, kind)}
              onStop={onStop}
            />
          )}
        </div>
      </div>
    </>
  )
}
