import { ArrowLeft } from 'lucide-react'
import type { PermissionOptionKind, SessionView } from '@mishu/protocol'
import { useMemo } from 'react'
import { deriveAgentWork } from '../conversation/agent-work.ts'
import type { ConversationState } from '../conversation/reducer.ts'
import { subagentSession } from '../conversation/subagent-session.ts'
import { useCodexSubagent } from '../state/useCodexSubagent.ts'
import { MessageActionsProvider } from '../state/message-actions.tsx'
import { ApprovalCard } from './ApprovalCard.tsx'
import { sessionHref } from './CommsViews.tsx'
import { StateDot } from './StateDot.tsx'
import { stepsText, SUBAGENT_DOT, subagentElapsed } from './subagent-format.ts'
import { Transcript } from './Transcript.tsx'
import type { TranscriptJump } from './Transcript.tsx'
import conversation from './Conversation.module.css'
import styles from './SubagentSession.module.css'

export interface SubagentSessionProps {
  readonly session: SessionView
  readonly parentTitle: string
  readonly state: ConversationState
  readonly subagentId: string
  readonly now: number
  readonly jump?: TranscriptJump | undefined
  readonly onOpenSubagent: (id: string) => void
  readonly onOpenShells: () => void
  readonly onAnswer: (requestId: string, kind: PermissionOptionKind) => Promise<void>
  readonly onStop: () => void
}

function Back({ session, parentTitle }: Pick<SubagentSessionProps, 'session' | 'parentTitle'>) {
  return (
    <a className={styles['back']} href={sessionHref(session.id)} title="Back to the parent session" data-testid="subagent-back">
      <ArrowLeft aria-hidden="true" />
      <span className={styles['backText']}>{parentTitle}</span>
    </a>
  )
}

export function SubagentSession({ session, parentTitle, state, subagentId, now, jump, onOpenSubagent, onOpenShells, onAnswer, onStop }: SubagentSessionProps) {
  const { blocks, turnEnds } = state
  const work = useMemo(() => deriveAgentWork({ blocks, turnEnds }), [blocks, turnEnds])
  const view = subagentSession(state, work, subagentId)
  const fromCodex = view?.entry.source === 'codex'
  const { snapshot, retry } = useCodexSubagent(session.id, fromCodex ? subagentId : null, view?.entry.state === 'running')
  if (view === null) {
    return (
      <div className={styles['missing']} data-testid="subagent-missing">
        <Back session={session} parentTitle={parentTitle} />
        <span>{state.synced ? 'This subagent is not in the session.' : 'Loading the subagent'}</span>
      </div>
    )
  }
  const { entry } = view
  const transcript = fromCodex ? snapshot?.state : view.state
  const steps = fromCodex ? transcript?.blocks.filter((block) => block.type === 'tool').length ?? 0 : entry.steps
  const elapsed = subagentElapsed(entry, now)
  const permission = view.state.permissions[0]
  const tool = permission?.toolCallId == null ? undefined : view.state.blocks.find((block) => block.type === 'tool' && block.toolCallId === permission.toolCallId)
  return (
    <>
      <div className={styles['bar']} data-testid="subagent-header" data-state={entry.state}>
        <Back session={session} parentTitle={parentTitle} />
        <div className={styles['title']}>
          <span className={styles['label']} data-testid="subagent-label">{entry.label}</span>
          <span className={styles['description']} data-testid="subagent-description">{entry.description}</span>
        </div>
        <div className={styles['facts']}>
          <StateDot kind={SUBAGENT_DOT[entry.state]} />
          <span data-testid="subagent-header-state">{entry.state}</span>
          {entry.background && <span className={styles['tag']}>background</span>}
          {steps > 0 && <span>{stepsText(steps)}</span>}
          {elapsed !== '' && <span className={styles['elapsed']}>{elapsed}</span>}
        </div>
      </div>
      <MessageActionsProvider value={null}>
        {fromCodex && snapshot?.error && (
          <div role="alert" className={styles['note']}>{snapshot.error} <button type="button" onClick={retry}>Retry</button></div>
        )}
        {transcript == null ? (
          !snapshot?.error && <div className={styles['missing']} role="status">Loading the Codex thread…</div>
        ) : fromCodex && transcript.blocks.length === 0 ? (
          <div className={styles['missing']}>Codex has not recorded any messages or tool calls for this subagent yet.</div>
        ) : <Transcript
          state={transcript}
          sessionId={`${session.id}/subagent/${subagentId}`}
          agent={session.agent}
          now={now}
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
            <div className={styles['note']} data-testid="subagent-note">This is the subagent&apos;s own run. Send messages from the parent session.</div>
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
