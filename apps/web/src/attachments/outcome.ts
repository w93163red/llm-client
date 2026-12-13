import type { ConversationView } from '../conversation/items.ts'

export interface PromptOutcome {
  readonly users: number
  readonly turns: number
  readonly rejection: string | null
}

export function promptOutcome({ items, turnEnds }: Pick<ConversationView, 'items' | 'turnEnds'>): PromptOutcome {
  const last = items.at(-1)
  const rejected = last?.type === 'error' && last.endedTurn === true && items.at(-2)?.type === 'user'
  return {
    users: items.filter((item) => item.type === 'user').length,
    turns: turnEnds.length,
    rejection: rejected ? last.message : null,
  }
}
