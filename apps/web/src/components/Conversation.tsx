import { useMemo, useState } from 'react'
import type { ConfigChoice, PermissionOptionKind, SessionView } from '@mishu/protocol'
import type { ReviewLogEntry } from '../api/skill-review.ts'
import { promptOutcome } from '../attachments/outcome.ts'
import { requestModelPicker } from '../lib/model-picker.ts'
import { deriveAgentWork } from '../conversation/agent-work.ts'
import type { ConversationState } from '../conversation/reducer.ts'
import { AgentWorkStrip } from './AgentWorkStrip.tsx'
import { ApprovalCard } from './ApprovalCard.tsx'
import { Composer } from './Composer.tsx'
import type { ComposerProps } from './Composer.tsx'
import type { ChildLink } from './ToolRow.tsx'
import { Transcript } from './Transcript.tsx'
import type { TranscriptJump } from './Transcript.tsx'
import styles from './Conversation.module.css'

export interface ConversationProps {
  session: SessionView
  state: ConversationState
  now: number
  childOf: (toolCallId: string) => ChildLink | undefined
  reviews?: readonly ReviewLogEntry[] | undefined
  onOpenShells: () => void
  onOpenSubagent: (id: string) => void
  onOpenWork?: (() => void) | undefined
  onSend: ComposerProps['onSend']
  onStop: () => void
  onEditQueued?: ((messageId: string, text: string) => Promise<void>) | undefined
  onRemoveQueued?: ((messageId: string) => Promise<void>) | undefined
  onResumeQueue?: (() => Promise<void>) | undefined
  onConfig?: ((configId: string, value: ConfigChoice) => Promise<void>) | undefined
  onAnswer: (requestId: string, kind: PermissionOptionKind) => Promise<void>
  jump?: TranscriptJump | undefined
}

export function Conversation({ session, state, now, childOf, reviews, onOpenShells, onOpenSubagent, onOpenWork, onSend, onStop, onEditQueued, onRemoveQueued, onResumeQueue, onConfig, onAnswer, jump }: ConversationProps) {
  const [sends, setSends] = useState(0)
  const send = (...message: Parameters<ConversationProps['onSend']>) => {
    setSends((count) => count + 1)
    return onSend(...message)
  }
  const { blocks, turnEnds } = state
  const work = useMemo(() => deriveAgentWork({ blocks, turnEnds }), [blocks, turnEnds])
  const permission = state.permissions[0]
  const tool = permission?.toolCallId == null ? undefined : state.blocks.find((block) => block.type === 'tool' && block.toolCallId === permission.toolCallId)
  const canPickModel = onConfig !== undefined && session.configOptions?.some((option) => option.category === 'model') === true
  return (
    <>
      <Transcript
        state={state}
        sessionId={session.id}
        agent={session.agent}
        now={now}
        childOf={childOf}
        reviews={reviews}
        subagents={work.subagents}
        onOpenSubagent={onOpenSubagent}
        onOpenShells={onOpenShells}
        onPickModel={canPickModel ? requestModelPicker : undefined}
        jump={jump}
        sends={sends}
      />
      <div className={styles['foot']}>
        <div className={styles['fade']} />
        <div className={styles['inner']}>
          {onOpenWork !== undefined && <AgentWorkStrip work={work} onOpen={onOpenWork} />}
          {permission === undefined ? (
            <Composer
              key={session.id}
              session={session}
              usage={state.usage}
              commands={state.commands}
              running={state.run.state === 'running'}
              onSend={send}
              onStop={onStop}
              onEditQueued={onEditQueued}
              onRemoveQueued={onRemoveQueued}
              onResumeQueue={onResumeQueue}
              onConfig={onConfig}
              outcome={promptOutcome(state)}
            />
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
