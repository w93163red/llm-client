import type { PermissionOptionKind } from '@mishu/protocol'
import type { SessionSummary } from '../api/types.ts'
import type { ConversationState } from '../conversation/reducer.ts'
import { ApprovalCard } from './ApprovalCard.tsx'
import { Composer } from './Composer.tsx'
import { Transcript } from './Transcript.tsx'
import styles from './Conversation.module.css'

export interface ConversationProps {
  session: SessionSummary
  state: ConversationState
  now: number
  onOpenShells: () => void
  onSend: (text: string) => Promise<void>
  onStop: () => void
  onAnswer: (requestId: string, kind: PermissionOptionKind) => Promise<void>
}

export function Conversation({ session, state, now, onOpenShells, onSend, onStop, onAnswer }: ConversationProps) {
  const permission = state.permissions[0]
  const tool = permission?.toolCallId == null ? undefined : state.blocks.find((block) => block.type === 'tool' && block.toolCallId === permission.toolCallId)
  return (
    <>
      <Transcript state={state} agent={session.agent} now={now} onOpenShells={onOpenShells} />
      <div className={styles['foot']}>
        <div className={styles['fade']} />
        <div className={styles['inner']}>
          {permission === undefined ? (
            <Composer
              key={session.id}
              session={session}
              usage={state.usage}
              running={state.run.state === 'running'}
              onSend={onSend}
              onStop={onStop}
            />
          ) : (
            <ApprovalCard
              key={permission.requestId}
              permission={permission}
              tool={tool?.type === 'tool' ? tool : undefined}
              agent={session.agent}
              modeLabel={session.agentMode}
              onAnswer={(kind) => onAnswer(permission.requestId, kind)}
            />
          )}
        </div>
      </div>
    </>
  )
}
