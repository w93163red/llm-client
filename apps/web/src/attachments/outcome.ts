import type { ConversationState } from '../conversation/reducer.ts'

export interface PromptOutcome {
  readonly users: number
  readonly idle: boolean
  readonly rejection: string | null
}

export function promptOutcome({ blocks, run }: Pick<ConversationState, 'blocks' | 'run'>): PromptOutcome {
  const last = blocks.at(-1)
  const rejected = last?.type === 'error' && last.endedTurn === true && blocks.at(-2)?.type === 'user'
  return {
    users: blocks.filter((block) => block.type === 'user').length,
    idle: run.state === 'idle',
    rejection: rejected ? last.message : null,
  }
}
