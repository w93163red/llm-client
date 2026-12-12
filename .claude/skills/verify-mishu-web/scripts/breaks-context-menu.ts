import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { runBreaks } from '../../../../scripts/verify/breaks.ts'
import type { Break } from '../../../../scripts/verify/breaks.ts'

const PROVIDER = 'apps/web/src/menu/MenuProvider.tsx'
const NATIVE = 'apps/web/src/menu/native.ts'
const PLACE = 'apps/web/src/menu/place.ts'
const MENU = 'apps/web/src/components/ContextMenu.tsx'
const BUILDERS = 'apps/web/src/menu/builders.ts'
const ROVING = 'apps/web/src/menu/useRovingAnchors.ts'
const RELATIONS = 'apps/web/src/sessions/comms.ts'
const COMMS = 'plugins/agent-comms/src/comms.ts'
const QUEUE = 'plugins/agent-comms/src/queue.ts'
const SESSIONS = 'plugins/acp-runtime/src/sessions.ts'
const PROTOCOL = 'packages/protocol/src/comms.ts'
const SERVER_CLOSE = 'apps/server/src/server.ts'
const MENUS = 'apps/web/src/state/useSessionMenus.ts'
const DIALOGS = 'apps/web/src/components/SessionDialogs.tsx'

const WEB = ['apps/web/test/context-menu.test.tsx', 'apps/web/test/context-menu-app.test.tsx', 'apps/web/test/menu-place.test.ts']
const SERVER = ['plugins/agent-comms/test/user-actions.test.ts', 'apps/server/test/comms-user.test.ts', 'plugins/acp-runtime/test/sessions.test.ts']

interface MenuBreak extends Break {
  readonly tests: readonly string[]
}

const web = (name: string, file: string, from: string, to: string): MenuBreak => ({ name, file, from, to, tests: WEB })
const server = (name: string, file: string, from: string, to: string): MenuBreak => ({ name, file, from, to, tests: SERVER })

const BREAKS: readonly MenuBreak[] = [
  web('a surface menu leaves the browser menu', PROVIDER, '        event.preventDefault()\n        event.stopPropagation()\n', '        event.stopPropagation()\n'),
  web('blank space keeps the browser menu', PROVIDER, '      event.preventDefault()\n    }\n    const onKey', '    }\n    const onKey'),
  web('a text field loses the browser menu', NATIVE, 'isTextField(element) || selectedAtPress', 'selectedAtPress'),
  web('selected text loses the browser menu', NATIVE, 'isTextField(element) || selectedAtPress || element', 'isTextField(element) || element'),
  web('the terminal loses the browser menu', NATIVE, "'[data-native-menu], .xterm'", "'[data-native-menu]'"),
  web('a checkbox keeps the browser menu', NATIVE, 'return TEXT_INPUT_TYPES.has(input.type)', 'return true'),
  web('the press on a selection is not remembered', PROVIDER, 'pressedOnSelection.current = secondary && selectionCovers', 'pressedOnSelection.current = false && selectionCovers'),
  web('Shift+F10 does not open the menu', NATIVE, "(event.key === 'F10' && event.shiftKey)", 'false'),
  web('the menu key does not open the menu', NATIVE, "event.key === 'ContextMenu' || ", ''),
  web('Shift+F10 inside a text field is taken over', PROVIDER, 'if (target === null || isTextField(target)) return', 'if (target === null) return'),
  web('a keyboard menu does not focus its first item', PROVIDER, '      KEYBOARD_EVENTS.add(synthetic)\n', ''),
  web('focus does not go back to the opener', PROVIDER, 'if (restoreFocus && current?.opener?.isConnected === true)', 'if (false)'),
  web('an item runs while the menu stays open', PROVIDER, '    close({ restoreFocus: true })\n    chosen.run?.()', '    chosen.run?.()'),
  web('a second right click reuses the first menu', PROVIDER, '<ContextMenu key={shown.serial} ', '<ContextMenu '),
  web('the menu does not flip at the window edge', PLACE, 'const fits = anchor + size <= room - margin', 'const fits = true'),
  web('the menu may leave the window', PLACE, 'return { position: clamp(position, margin, room - margin - size), flipped: !fits }', 'return { position, flipped: !fits }'),
  web('a submenu never opens on the left', PLACE, 'const opensRight = parent.right - SUBMENU_OVERLAP + size.width <= viewport.width - margin', 'const opensRight = true'),
  web('a keyboard menu anchors at the top of the element', PLACE, '    y: clamp(box.bottom, margin, viewport.height - margin),', '    y: clamp(box.top, margin, viewport.height - margin),'),
  web('Escape does not close the menu', MENU, "        else controls.closeAll({ restoreFocus: true })\n        return\n      case 'Tab':", "        return\n      case 'Tab':"),
  web('Tab leaves the menu open and moves focus behind it', MENU, "      case 'Tab':\n        handled()\n        controls.closeAll({ restoreFocus: true })\n        return", "      case 'Tab':\n        return"),
  web('the arrows do not wrap', MENU, 'focusIndex(indexes[(position + direction + indexes.length) % indexes.length])', 'focusIndex(indexes[Math.min(Math.max(position + direction, 0), indexes.length - 1)])'),
  web('a disabled item can be activated', MENU, "if (entry?.kind !== 'item' || isDisabled(entry)) return", "if (entry?.kind !== 'item') return"),
  web('typeahead finds nothing', MENU, 'entry.label.toLowerCase().startsWith(text.toLowerCase())', 'false'),
  web('ArrowLeft does not close a submenu', MENU, "      case 'ArrowLeft':\n        handled()\n        if (depth > 0) onLeave()\n        return", "      case 'ArrowLeft':\n        handled()\n        return"),
  web('handled keys reach the rest of the page', MENU, '      event.preventDefault()\n      event.stopPropagation()\n    }\n    switch', '      event.preventDefault()\n    }\n    switch'),
  web('a press outside does not close the menu', MENU, 'if (!inside(event.target)) controls.closeAll({ restoreFocus: false })', 'if (inside(event.target)) controls.closeAll({ restoreFocus: false })'),
  web('a hover-opened submenu takes focus', MENU, 'if (!placed || (depth > 0 && !focusFirst)) return', 'if (!placed) return'),
  web('Delete is enabled while the session runs', BUILDERS, 'disabledReason: deleteBlocker(session) ?? undefined,', 'disabledReason: undefined,'),
  web('the depth cap is off by one in the menu', BUILDERS, 'delegationDepth(session, deps.sessions) >= MAX_DELEGATION_DEPTH', 'delegationDepth(session, deps.sessions) > MAX_DELEGATION_DEPTH'),
  web('Stop is enabled when nothing runs', BUILDERS, "running ? undefined : 'Nothing is running in this session'", 'undefined'),
  web('the parent is not an addressable relative', RELATIONS, 'other.id === session.parent || other.parent === session.id', 'other.parent === session.id'),
  web('a message to a sub-session is sent from the sub-session', BUILDERS, "deps.message(parent, [session], '')", "deps.message(session, [parent], '')"),
  web('a quote loses its marker', BUILDERS, "line === '' ? '>' : `> ${line}`", 'line'),
  web('a refused clipboard says nothing', MENUS, "copyText(text).catch(() => { setDialog({ kind: 'copy-failed', text }) })", 'copyText(text).catch(() => undefined)'),
  web('agents that cannot be loaded say nothing', DIALOGS, "        setLoadError(failureText(error, 'The agents could not be loaded.'))\n", ''),
  web('no message is reachable by keyboard', ROVING, 'anchor.tabIndex = anchor === current ? 0 : -1', 'anchor.tabIndex = -1'),
  server('the user route skips the allow policy', COMMS, 'if (!this.#allow(caller, target)) {', 'if (this.#allow === undefined) {'),
  server('the depth cap is off by one', COMMS, 'if (depth >= MAX_DEPTH) return refused(', 'if (depth > MAX_DEPTH) return refused('),
  server('a user message is framed as agent text', COMMS, "message.origin === 'user'\n      ?", "message.origin === 'nobody'\n      ?"),
  server('a user task is framed as agent text', COMMS, "origin === 'user'\n      ? [`Task from the user", "origin === 'nobody'\n      ? [`Task from the user"),
  server('the origin is lost after a restart', QUEUE, "...(origin === undefined ? {} : { origin }), text, createdAt, state: 'queued' }", "text, createdAt, state: 'queued' }"),
  server('a rename does not lock the title', SESSIONS, 'this.#update(id, { title, titleLocked: true })', 'this.#update(id, { title })'),
  server('a rename writes no title event', SESSIONS, "    this.#append(id, [{ kind: 'title', text: title }])\n", ''),
  server('the server closes the sessions before agent comms', SERVER_CLOSE, '      await pluginManager.dispose()\n      await sessions.close()\n    },', '      await sessions.close()\n      await pluginManager.dispose()\n    },'),
  server('the prompt is not trimmed', PROTOCOL, 'prompt: z.string().trim().min(1),', 'prompt: z.string().min(1),'),
]

const root = resolve(import.meta.dirname, '../../../..')

process.exitCode = await runBreaks({
  repo: root,
  breaks: BREAKS,
  filter: process.argv.slice(2),
  key: (b) => (b.tests === WEB ? 'web' : 'server'),
  test: (b) => {
    const run = spawnSync('bunx', ['vitest', 'run', ...b.tests], { cwd: root, encoding: 'utf8' })
    const line = /^\s*(?:×|✗|FAIL).*$/m.exec(run.stdout)?.[0]?.trim() ?? ''
    return { red: run.status === 1 && line !== '', line: line.slice(0, 200) }
  },
})
