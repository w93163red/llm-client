import type { SendKeyMode } from './sendKey.ts'

export interface KeyFacts {
  readonly key: string
  readonly keyCode: number
  readonly shiftKey: boolean
  readonly ctrlKey: boolean
  readonly metaKey: boolean
  readonly altKey: boolean
  readonly isComposing: boolean
  readonly defaultPrevented: boolean
  readonly timeStamp: number
}

export type KeyAction = 'send' | 'swallow' | 'leave'

const IME_KEY_CODE = 229

const STALE_AFTER_MS = 500

const CLOCK_SLACK_MS = 10

export class CompositionTracker {
  #composing = false
  #endedAt: number | null = null
  #sameTurn = false

  get composing(): boolean {
    return this.#composing
  }

  start(): void {
    this.#composing = true
    this.#endedAt = null
    this.#sameTurn = false
  }

  end(timeStamp: number): void {
    this.#composing = false
    this.#endedAt = timeStamp
    this.#sameTurn = true
    setTimeout(() => { this.#sameTurn = false }, 0)
  }

  clear(): void {
    this.#endedAt = null
    this.#sameTurn = false
  }

  reset(): void {
    this.#composing = false
    this.clear()
  }

  takeEnterAfterEnd(keyTimeStamp: number): boolean {
    const ended = this.#endedAt
    const pressedBeforeItEnded = ended !== null && keyTimeStamp <= ended + CLOCK_SLACK_MS && ended - keyTimeStamp < STALE_AFTER_MS
    const confirms = this.#sameTurn || pressedBeforeItEnded
    this.clear()
    return confirms
  }
}

export function ownedByInputMethod(facts: KeyFacts, tracker: CompositionTracker): boolean {
  return tracker.composing || facts.isComposing || facts.keyCode === IME_KEY_CODE || facts.key === 'Process'
}

function isEnter(facts: KeyFacts): boolean {
  return facts.key === 'Enter' || (facts.key === 'Unidentified' && facts.keyCode === 13)
}

export function decideKey(facts: KeyFacts, mode: SendKeyMode, tracker: CompositionTracker): KeyAction {
  if (facts.defaultPrevented) return 'leave'
  if (ownedByInputMethod(facts, tracker)) return 'leave'
  if (!isEnter(facts)) {
    tracker.clear()
    return 'leave'
  }
  if (tracker.takeEnterAfterEnd(facts.timeStamp)) return 'swallow'
  if (facts.altKey) return 'leave'
  if (facts.shiftKey) return 'leave'
  if (mode === 'modifier') return facts.metaKey || facts.ctrlKey ? 'send' : 'leave'
  return 'send'
}
