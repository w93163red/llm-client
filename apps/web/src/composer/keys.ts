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

export type KeyAction = 'send' | 'queue' | 'swallow' | 'leave'

export type MenuKeyAction = 'previous' | 'next' | 'pick' | 'close' | 'swallow' | 'leave'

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

function ownedByInputMethod(facts: KeyFacts, tracker: CompositionTracker): boolean {
  return tracker.composing || facts.isComposing || facts.keyCode === IME_KEY_CODE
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
  if (facts.shiftKey) return 'leave'
  if (facts.altKey) return 'queue'
  if (mode === 'modifier') return facts.metaKey || facts.ctrlKey ? 'send' : 'leave'
  return 'send'
}

function hasModifier(facts: KeyFacts): boolean {
  return facts.altKey || facts.ctrlKey || facts.metaKey || facts.shiftKey
}

export function decideMenuKey(facts: KeyFacts, tracker: CompositionTracker): MenuKeyAction {
  if (facts.defaultPrevented) return 'leave'
  if (ownedByInputMethod(facts, tracker)) return 'leave'
  if (isEnter(facts)) {
    if (hasModifier(facts)) return 'leave'
    return tracker.takeEnterAfterEnd(facts.timeStamp) ? 'swallow' : 'pick'
  }
  if (hasModifier(facts)) return 'leave'
  const action: MenuKeyAction =
    facts.key === 'ArrowDown' ? 'next'
    : facts.key === 'ArrowUp' ? 'previous'
    : facts.key === 'Tab' ? 'pick'
    : facts.key === 'Escape' ? 'close'
    : 'leave'
  if (action !== 'leave') tracker.clear()
  return action
}
