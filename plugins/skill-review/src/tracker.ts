import type { TranscriptEvent } from '@mishu/protocol'
import { REVIEW_DISPLAY } from './prompt.ts'

export type TrackerSignal = 'due' | 'review-ended' | null

const WRITING_KINDS = new Set(['edit', 'delete', 'move', 'execute', 'other'])

function touchesLibrary(text: string, library: string): boolean {
  return text.includes(`${library}/`)
}

export function isSkillWrite(event: TranscriptEvent, library: string): boolean {
  if (event.kind === 'tool.start') {
    if (!WRITING_KINDS.has(event.toolKind)) return false
    return touchesLibrary(`${event.title}\n${JSON.stringify(event.rawInput ?? '')}`, library)
  }
  if (event.kind === 'tool.update') {
    return event.content.some((part) => part.type === 'diff' && touchesLibrary(part.path, library))
  }
  return false
}

export class SessionTracker {
  #count = 0
  #inReview = false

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

  feed(event: TranscriptEvent, library: string, threshold: number): TrackerSignal {
    switch (event.kind) {
      case 'user':
        this.#inReview = event.text === REVIEW_DISPLAY
        if (this.#inReview) this.#count = 0
        return null
      case 'tool.start':
      case 'tool.update':
        if (this.#inReview) return null
        if (isSkillWrite(event, library)) this.#count = 0
        else if (event.kind === 'tool.start') this.#count++
        return null
      case 'status': {
        if (event.status.state !== 'idle') return null
        const wasReview = this.#inReview
        this.#inReview = false
        if (wasReview) return 'review-ended'
        if (event.status.stopReason === 'cancelled') return null
        return this.#count >= threshold ? 'due' : null
      }
      default:
        return null
    }
  }
}
