import type { TranscriptEvent } from '@mishu/protocol'

export type TrackerSignal = 'due' | 'review-ended' | null

const WRITING_KINDS = new Set(['edit', 'delete', 'move', 'execute', 'other'])

export interface TrackerConfig {
  readonly roots: readonly string[]
  readonly threshold: number
  readonly writingSkill: string | null
}

const touches = (text: string, roots: readonly string[]): boolean => roots.some((root) => text.includes(`${root}/`))

export function isSkillWrite(event: TranscriptEvent, roots: readonly string[]): boolean {
  if (event.kind === 'tool.start') {
    if (!WRITING_KINDS.has(event.toolKind)) return false
    return touches(`${event.title}\n${JSON.stringify(event.rawInput ?? '')}`, roots)
  }
  if (event.kind === 'tool.update') {
    return event.content.some((part) => part.type === 'diff' && touches(part.path, roots))
  }
  return false
}

const PAPER_FILE = /\.(?:tex|bib)\b/
const EDITING_KINDS = new Set(['edit', 'delete', 'move'])

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// A session is academic writing when the user asks for the writing skill, a tool call names it, or a .tex or .bib file is edited.
export function isWritingEvent(event: TranscriptEvent, skill: string | null): boolean {
  switch (event.kind) {
    case 'user':
      return skill !== null && new RegExp(`(?:^|\\s)[/$]${escaped(skill)}(?:\\s|$)`).test(event.text)
    case 'tool.start': {
      const text = `${event.title}\n${JSON.stringify(event.rawInput ?? '')}`
      return (skill !== null && text.includes(skill)) || (EDITING_KINDS.has(event.toolKind) && PAPER_FILE.test(text))
    }
    case 'tool.update':
      return event.content.some((part) => part.type === 'diff' && PAPER_FILE.test(part.path))
    default:
      return false
  }
}

export class SessionTracker {
  #count = 0
  #inReview = false
  #writing = false

  get writing(): boolean {
    return this.#writing
  }

  get count(): number {
    return this.#count
  }

  get inReview(): boolean {
    return this.#inReview
  }

  restore(count: number): void {
    this.#count = count
  }

  reset(): void {
    this.#count = 0
  }

  feed(event: TranscriptEvent, { roots, threshold, writingSkill }: TrackerConfig): TrackerSignal {
    switch (event.kind) {
      case 'user':
        this.#inReview = event.origin === 'skill-review'
        if (this.#inReview) this.#count = 0
        else if (isWritingEvent(event, writingSkill)) this.#writing = true
        return null
      case 'tool.start':
      case 'tool.update':
        if (this.#inReview) return null
        if (isWritingEvent(event, writingSkill)) this.#writing = true
        if (isSkillWrite(event, roots)) this.#count = 0
        else if (event.kind === 'tool.start') this.#count++
        return null
      case 'status': {
        if (event.status.state !== 'idle') return null
        const wasReview = this.#inReview
        this.#inReview = false
        if (wasReview) return 'review-ended'
        if (event.status.stopReason === 'cancelled' || event.status.stopReason === 'failed') return null
        return this.#count >= threshold ? 'due' : null
      }
      default:
        return null
    }
  }
}
