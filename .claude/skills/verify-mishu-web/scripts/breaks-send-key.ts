import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { runBreaks } from '../../../../scripts/verify/breaks.ts'
import type { Break } from '../../../../scripts/verify/breaks.ts'

const KEYS = 'apps/web/src/composer/keys.ts'
const HOOK = 'apps/web/src/composer/useComposerKeys.ts'
const STORE = 'apps/web/src/composer/sendKey.ts'
const TESTS = ['apps/web/test/send-key.test.ts', 'apps/web/test/send-key-ui.test.tsx']

const BREAKS: readonly Break[] = [
  { name: 'isComposing no longer defers to the input method', file: KEYS, from: 'tracker.composing || facts.isComposing ||', to: 'tracker.composing ||' },
  { name: 'keyCode 229 no longer defers to the input method', file: KEYS, from: ' || facts.keyCode === IME_KEY_CODE', to: '' },
  { name: 'an open composition is not tracked', file: KEYS, from: '    this.#composing = true\n', to: '' },
  { name: 'compositionend does not close the composition', file: KEYS, from: '    this.#composing = false\n    this.#endedAt = timeStamp', to: '    this.#endedAt = timeStamp' },
  { name: 'the Enter after compositionend is not swallowed', file: KEYS, from: "if (tracker.takeEnterAfterEnd(facts.timeStamp)) return 'swallow'", to: '' },
  { name: 'the same event-loop turn is not recognised', file: KEYS, from: '    this.#sameTurn = true\n    setTimeout', to: '    setTimeout' },
  { name: 'the same-turn flag never expires', file: KEYS, from: 'setTimeout(() => { this.#sameTurn = false }, 0)', to: '' },
  { name: 'the timestamp rule is dropped', file: KEYS, from: 'this.#sameTurn || pressedBeforeItEnded', to: 'this.#sameTurn' },
  { name: 'a later Enter counts as confirming', file: KEYS, from: 'keyTimeStamp <= ended + CLOCK_SLACK_MS', to: 'Math.abs(keyTimeStamp - ended) <= STALE_AFTER_MS' },
  { name: 'a stale confirm never expires', file: KEYS, from: ' && ended - keyTimeStamp < STALE_AFTER_MS', to: '' },
  { name: 'one confirm swallows every Enter', file: KEYS, from: '    this.clear()\n    return confirms', to: '    return confirms' },
  { name: 'another key keeps the confirm alive', file: KEYS, from: "    tracker.clear()\n    return 'leave'", to: "    return 'leave'" },
  { name: 'blur keeps an open composition', file: KEYS, from: '    this.#composing = false\n    this.clear()', to: '    this.clear()' },
  { name: 'a menu that prevented the key is overridden', file: KEYS, from: "tracker: CompositionTracker): KeyAction {\n  if (facts.defaultPrevented) return 'leave'\n", to: 'tracker: CompositionTracker): KeyAction {\n' },
  { name: 'Shift+Enter sends', file: KEYS, from: "  if (facts.shiftKey) return 'leave'\n", to: '' },
  { name: 'Alt+Enter does not queue', file: KEYS, from: "  if (facts.altKey) return 'queue'\n", to: '' },
  { name: 'plain Enter sends in ⌘Enter mode', file: KEYS, from: "if (mode === 'modifier') return", to: "if (mode === 'never') return" },
  { name: 'Ctrl+Enter does not send in ⌘Enter mode', file: KEYS, from: 'facts.metaKey || facts.ctrlKey ? ', to: 'facts.metaKey ? ' },
  { name: 'a key that reports Unidentified is not Enter', file: KEYS, from: " || (facts.key === 'Unidentified' && facts.keyCode === 13)", to: '' },
  { name: 'the swallowed Enter still makes a new line', file: HOOK, from: "        event.preventDefault()\n        if (action === 'send')", to: "        if (action === 'send')" },
  { name: 'the composer ignores compositionend', file: HOOK, from: 'tracker.end(event.nativeEvent.timeStamp)', to: 'undefined' },
  { name: 'the composer ignores compositionstart', file: HOOK, from: 'onCompositionStart: () => { tracker.start() }', to: 'onCompositionStart: () => undefined' },
  { name: 'the composer keeps a composition across a blur', file: HOOK, from: 'onBlur: () => { tracker.reset() }', to: 'onBlur: () => undefined' },
  { name: 'keyCode is not read from the event', file: HOOK, from: 'keyCode: deprecatedKeyCode(nativeEvent),', to: 'keyCode: 0,' },
  { name: 'a stored ⌘Enter choice is forgotten', file: STORE, from: 'window.localStorage.setItem(KEY, mode)', to: 'undefined' },
  { name: 'the default is ⌘Enter', file: STORE, from: "export const DEFAULT_SEND_KEY: SendKeyMode = 'enter'", to: "export const DEFAULT_SEND_KEY: SendKeyMode = 'modifier'" },
  { name: 'a garbage stored value is accepted', file: STORE, from: "return value === 'enter' || value === 'modifier'", to: "return typeof value === 'string'" },
  { name: 'a Mac names the key Ctrl+Enter', file: STORE, from: "return mac ? '⌘Enter' : 'Ctrl+Enter'", to: "return 'Ctrl+Enter'" },
  { name: 'the placeholder does not name the key', file: STORE, from: "return mode === 'enter' ? base :", to: 'return true ? base :' },
  { name: 'the button title does not name the key', file: 'apps/web/src/components/Composer.tsx', from: '`Send (${sendKeyLabel(input.mode)})`', to: "'Send'" },
  { name: 'the composer field does not use the shared key hook', file: 'apps/web/src/composer/useComposerInput.ts', from: 'onKeyDown: keys.props.onKeyDown,', to: 'onKeyDown: () => undefined,' },
]

const root = resolve(import.meta.dirname, '../../../..')

process.exitCode = await runBreaks({
  repo: root,
  breaks: BREAKS,
  filter: process.argv.slice(2),
  key: () => 'send-key',
  test: () => {
    const run = spawnSync('bunx', ['vitest', 'run', ...TESTS], { cwd: root, encoding: 'utf8' })
    const line = /^\s*(?:×|✗|FAIL).*$/m.exec(run.stdout)?.[0]?.trim() ?? ''
    return { red: run.status === 1 && line !== '', line: line.slice(0, 200) }
  },
})
