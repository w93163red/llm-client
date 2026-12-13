import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { runBreaks } from '../../../../scripts/verify/breaks.ts'
import type { Break } from '../../../../scripts/verify/breaks.ts'

interface StreamBreak extends Break {
  readonly guard: string
}

const SERVER = 'apps/server/src/server.ts'
const VISIBILITY = 'apps/web/src/api/tab-visibility.ts'
const APP_EVENTS = 'apps/web/src/api/app-events.ts'
const CLIENT = 'apps/web/src/api/client.ts'
const MOCK = 'apps/web/src/api/mock.ts'
const CLIENT_TEST = 'apps/web/test/client.test.ts'
const MOCK_TEST = 'apps/web/test/mock.test.ts'
const KEEP_ALIVE_TEST = 'apps/server/test/keep-alive.test.ts'
const APP_EVENTS_TEST = 'apps/web/test/app-events.test.tsx'
const SESSION_CHAT = 'apps/web/src/chat/session-chat.ts'
const CHAT_TEST = 'apps/web/test/chat-session.test.tsx'
const CHAT_VISIBILITY_TEST = 'apps/web/test/chat-visibility.test.tsx'

const BREAKS: readonly StreamBreak[] = [
  { name: 'the keep-alive timeout is back at Node default', file: SERVER, from: 'const KEEP_ALIVE_TIMEOUT_MS = 65_000', to: 'const KEEP_ALIVE_TIMEOUT_MS = 5_000', guard: KEEP_ALIVE_TEST },
  { name: 'the keep-alive timeout is not applied', file: SERVER, from: '  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS\n', to: '', guard: KEEP_ALIVE_TEST },
  { name: 'a hidden tab releases at once', file: VISIBILITY, from: 'HIDDEN_GRACE_MS = 10_000', to: 'HIDDEN_GRACE_MS = 0', guard: APP_EVENTS_TEST },
  { name: 'a tab that turns visible keeps its grace timer', file: VISIBILITY, from: '    clearTimeout(timer)\n    timer = undefined\n    if (!released) return', to: '    if (!released) return', guard: APP_EVENTS_TEST },
  { name: 'a tab that turns visible does not resume', file: VISIBILITY, from: '    released = false\n    resume()', to: '    released = false', guard: APP_EVENTS_TEST },
  { name: 'a tab that starts hidden is not given a grace timer', file: VISIBILITY, from: "  if (document.visibilityState === 'hidden') startGrace()\n  document.addEventListener", to: '  document.addEventListener', guard: APP_EVENTS_TEST },
  { name: 'the app events stream ignores visibility', file: APP_EVENTS, from: 'stopWatchingVisibility = releaseWhileHidden(close, reconnectIfClosed)', to: 'stopWatchingVisibility = () => undefined', guard: APP_EVENTS_TEST },
  { name: 'the Chat reopens with a reset', file: SESSION_CHAT, from: '    if (this.#close !== null) return\n    this.#replaying = true\n', to: '    if (this.#close !== null) return\n    this.#reset()\n    this.#replaying = true\n', guard: CHAT_TEST },
  { name: 'a reset keeps the old cursor', file: SESSION_CHAT, from: "          this.#epoch = ''\n          this.#enqueue(() => { this.#reset() })", to: '          this.#enqueue(() => { this.#reset() })', guard: CHAT_TEST },
  { name: 'a reset drops the events that follow it', file: SESSION_CHAT, from: "          this.#held = []\n          this.#replaying = true\n          this.#epoch = ''\n          this.#enqueue(() => { this.#reset() })", to: "          this.#enqueue(() => { this.#held = []; this.#replaying = true; this.#epoch = ''; this.#reset() })", guard: CHAT_TEST },
  { name: 'the Chat shows the run state before the Chat has the chunks', file: SESSION_CHAT, from: '      await task()\n      await this.#drain()\n', to: '      await task()\n', guard: CHAT_TEST },
  { name: 'the Chat publishes before the queue of events is empty', file: SESSION_CHAT, from: '    if (this.#chatBehindTranslator) return\n', to: '', guard: CHAT_TEST },
  { name: 'the Chat stream ignores visibility', file: SESSION_CHAT, from: 'const stopWatching = releaseWhileHidden(hide, () => { this.#connect() })', to: 'const stopWatching = () => undefined', guard: CHAT_VISIBILITY_TEST },
  { name: 'the Chat reopens with no cursor', file: SESSION_CHAT, from: "seen >= 0 && this.#epoch !== '' ? `${this.#epoch}.${String(seen)}` : undefined,", to: 'undefined,', guard: CHAT_TEST },
  { name: 'the Chat never records the cursor', file: SESSION_CHAT, from: "onCursor: (cursor) => { this.#epoch = cursor.slice(0, cursor.lastIndexOf('.')) },", to: 'onCursor: () => undefined,', guard: CHAT_TEST },
  { name: 'the client drops the cursor from the URL', file: CLIENT, from: "after === undefined ? sessionPath(id, 'events') : `${sessionPath(id, 'events')}?after=${encodeURIComponent(after)}`", to: "sessionPath(id, 'events')", guard: CLIENT_TEST },
  { name: 'the client never reports an event id as the cursor', file: CLIENT, from: "if (message.lastEventId !== '') handlers.onCursor(message.lastEventId)", to: '', guard: CLIENT_TEST },
  { name: 'the mock replays everything after a cursor', file: MOCK, from: 'if (event.seq > seen) deliver(handlers, event)', to: 'deliver(handlers, event)', guard: MOCK_TEST },
  { name: 'the mock does not reset on a cursor it does not know', file: MOCK, from: 'if (after !== undefined && !resumable) handlers.onReset()', to: '', guard: MOCK_TEST },
]

const root = resolve(import.meta.dirname, '../../../..')

process.exitCode = await runBreaks({
  repo: root,
  breaks: BREAKS,
  filter: process.argv.slice(2),
  key: (b) => b.guard,
  test: (b) => {
    const run = spawnSync('bunx', ['vitest', 'run', b.guard], { cwd: root, encoding: 'utf8' })
    const line = /^\s*(?:×|✗|FAIL).*$/m.exec(run.stdout)?.[0]?.trim() ?? ''
    return { red: run.status === 1 && line !== '', line: line.slice(0, 200) }
  },
})
