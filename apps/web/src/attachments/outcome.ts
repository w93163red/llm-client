import type { ConversationView } from '../conversation/items.ts'

export interface PromptOutcome {
  readonly users: number
  readonly idle: boolean
  readonly rejection: string | null
}

export function promptOutcome({ items, run }: Pick<ConversationView, 'items' | 'run'>): PromptOutcome {
  const last = items.at(-1)
  const rejected = last?.type === 'error' && last.endedTurn === true && items.at(-2)?.type === 'user'
  return {
    users: items.filter((item) => item.type === 'user').length,
    idle: run.state === 'idle',
    rejection: rejected ? last.message : null,
  }
}
