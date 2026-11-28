import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CompositionTracker, decideKey } from '../src/composer/keys.ts'
import type { KeyAction, KeyFacts } from '../src/composer/keys.ts'
import { isMac, modifierEnterLabel, placeholderFor, sendKeyLabel } from '../src/composer/sendKey.ts'
import type { SendKeyMode } from '../src/composer/sendKey.ts'

const press = (over: Partial<KeyFacts> = {}): KeyFacts => ({
  key: 'Enter', keyCode: 13, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, isComposing: false, defaultPrevented: false, timeStamp: 10_000, ...over,
})

const decide = (mode: SendKeyMode, facts: Partial<KeyFacts> = {}, tracker = new CompositionTracker()): KeyAction => decideKey(press(facts), mode, tracker)

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('Enter to send', () => {
  it.each<[string, Partial<KeyFacts>, KeyAction]>([
    ['Enter', {}, 'send'],
    ['Shift+Enter', { shiftKey: true }, 'leave'],
    ['⌘Enter', { metaKey: true }, 'send'],
    ['Ctrl+Enter', { ctrlKey: true }, 'send'],
    ['Alt+Enter', { altKey: true }, 'queue'],
    ['Alt+Shift+Enter', { altKey: true, shiftKey: true }, 'leave'],
    ['a letter', { key: 'a', keyCode: 65 }, 'leave'],
    ['a key that reports Unidentified with keyCode 13', { key: 'Unidentified' }, 'send'],
  ])('%s', (_name, facts, expected) => {
    expect(decide('enter', facts)).toBe(expected)
  })
})

describe('⌘Enter to send', () => {
  it.each<[string, Partial<KeyFacts>, KeyAction]>([
    ['Enter', {}, 'leave'],
    ['Shift+Enter', { shiftKey: true }, 'leave'],
    ['⌘Enter', { metaKey: true }, 'send'],
    ['Ctrl+Enter', { ctrlKey: true }, 'send'],
    ['⌘Shift+Enter', { metaKey: true, shiftKey: true }, 'leave'],
    ['Alt+Enter', { altKey: true }, 'queue'],
    ['Alt+Shift+Enter', { altKey: true, shiftKey: true }, 'leave'],
  ])('%s', (_name, facts, expected) => {
    expect(decide('modifier', facts)).toBe(expected)
  })
})

describe.each<SendKeyMode>(['enter', 'modifier'])('an input method in %s mode', (mode) => {
  const confirm: Partial<KeyFacts> = mode === 'enter' ? {} : { metaKey: true }

  it('leaves a key with isComposing to the input method', () => {
    expect(decide(mode, { ...confirm, isComposing: true })).toBe('leave')
  })

  it('leaves keyCode 229 to the input method', () => {
    expect(decide(mode, { ...confirm, keyCode: 229 })).toBe('leave')
    expect(decide(mode, { ...confirm, key: 'Process', keyCode: 229 })).toBe('leave')
  })

  it('leaves Enter while a composition is open even when the event says it is not composing', () => {
    const tracker = new CompositionTracker()
    tracker.start()
    expect(decideKey(press(confirm), mode, tracker)).toBe('leave')
  })

  it('swallows the Enter that WebKit delivers after compositionend, once, and the next Enter acts as usual', () => {
    const tracker = new CompositionTracker()
    tracker.start()
    tracker.end(542)
    expect(decideKey(press({ ...confirm, timeStamp: 539 }), mode, tracker)).toBe('swallow')
    vi.advanceTimersByTime(1)
    expect(decideKey(press({ ...confirm, timeStamp: 900 }), mode, tracker)).toBe('send')
  })

  it('swallows an Enter delivered in the same event-loop turn as compositionend whatever its timestamp says', () => {
    const tracker = new CompositionTracker()
    tracker.end(100)
    expect(decideKey(press({ ...confirm, timeStamp: 5000 }), mode, tracker)).toBe('swallow')
  })

  it('swallows one Enter per compositionend, even inside the same turn', () => {
    const tracker = new CompositionTracker()
    tracker.end(100)
    expect(decideKey(press({ ...confirm, timeStamp: 5000 }), mode, tracker)).toBe('swallow')
    expect(decideKey(press({ ...confirm, timeStamp: 5000 }), mode, tracker)).toBe('send')
  })

  it('does not swallow an Enter pressed after the composition was confirmed another way', () => {
    const tracker = new CompositionTracker()
    tracker.end(1000)
    vi.advanceTimersByTime(1)
    expect(decideKey(press({ ...confirm, timeStamp: 1250 }), mode, tracker)).toBe('send')
  })

  it('forgets a confirm that nobody followed', () => {
    const tracker = new CompositionTracker()
    tracker.end(2000)
    vi.advanceTimersByTime(1)
    expect(decideKey(press({ ...confirm, timeStamp: 1400 }), mode, tracker)).toBe('send')
  })

  it('handles Korean Chrome, where Enter reports isComposing and then arrives again after compositionend', () => {
    const tracker = new CompositionTracker()
    tracker.start()
    expect(decideKey(press({ ...confirm, keyCode: 229, isComposing: true, timeStamp: 495 }), mode, tracker)).toBe('leave')
    tracker.end(500)
    expect(decideKey(press({ ...confirm, timeStamp: 495 }), mode, tracker)).toBe('swallow')
    vi.advanceTimersByTime(1)
    expect(decideKey(press({ ...confirm, timeStamp: 900 }), mode, tracker)).toBe('send')
  })

  it('stops expecting a confirming Enter once any other key was pressed', () => {
    const tracker = new CompositionTracker()
    tracker.end(100)
    expect(decideKey(press({ key: 'a', keyCode: 65, timeStamp: 101 }), mode, tracker)).toBe('leave')
    expect(decideKey(press({ ...confirm, timeStamp: 100 }), mode, tracker)).toBe('send')
  })

  it('reset (blur) drops an open composition whose end never came', () => {
    const tracker = new CompositionTracker()
    tracker.start()
    tracker.reset()
    expect(decideKey(press(confirm), mode, tracker)).toBe('send')
  })
})

describe('the tolerance around compositionend', () => {
  const action = (keyStamp: number): KeyAction => {
    const tracker = new CompositionTracker()
    tracker.end(1000)
    vi.advanceTimersByTime(1)
    return decideKey(press({ timeStamp: keyStamp }), 'enter', tracker)
  }

  it('swallows a keydown stamped up to 10 ms after compositionend and up to 499 ms before it', () => {
    expect([action(1010), action(501)]).toEqual(['swallow', 'swallow'])
  })

  it('sends for one stamped 11 ms after it or 500 ms before it', () => {
    expect([action(1011), action(500)]).toEqual(['send', 'send'])
  })
})

describe('a menu that owns Enter', () => {
  it.each<SendKeyMode>(['enter', 'modifier'])('is left alone in %s mode when it already prevented the key', (mode) => {
    expect(decide(mode, { defaultPrevented: true, metaKey: true })).toBe('leave')
  })
})

describe('the names of the keys', () => {
  it('says ⌘Enter on a Mac and Ctrl+Enter elsewhere', () => {
    expect(isMac('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15')).toBe(true)
    expect(isMac('Mozilla/5.0 (X11; Linux x86_64) Chrome/130.0')).toBe(false)
    expect([modifierEnterLabel(true), modifierEnterLabel(false)]).toEqual(['⌘Enter', 'Ctrl+Enter'])
    expect([sendKeyLabel('enter', true), sendKeyLabel('modifier', true), sendKeyLabel('modifier', false)]).toEqual(['Enter', '⌘Enter', 'Ctrl+Enter'])
    expect([placeholderFor('Ask anything…', 'enter', true), placeholderFor('Ask anything…', 'modifier', true), placeholderFor('Describe the task', 'modifier', false)]).toEqual(['Ask anything…', 'Ask anything… (⌘Enter to send)', 'Describe the task (Ctrl+Enter to send)'])
  })
})
