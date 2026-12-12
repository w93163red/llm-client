import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { runBreaks } from '../../../../scripts/verify/breaks.ts'
import type { Break as BaseBreak } from '../../../../scripts/verify/breaks.ts'

type Guard =
  | { readonly kind: 'vitest'; readonly target: string }
  | { readonly kind: 'scenario'; readonly target: string }

interface Break extends BaseBreak {
  readonly guard: Guard
}

const REACH = 'apps/web/src/api/reach.ts'
const CLIENT = 'apps/web/src/api/client.ts'
const BANNER = 'apps/web/src/components/ConnectionBanner.tsx'
const CLIENT_TEST: Guard = { kind: 'vitest', target: 'apps/web/test/reach.test.ts' }
const UI_TEST: Guard = { kind: 'vitest', target: 'apps/web/test/reach-ui.test.tsx' }
const SCENARIO: Guard = { kind: 'scenario', target: 'real-server-outage' }

const BREAKS: readonly Break[] = [
  { name: 'a POST is retried like a GET', file: CLIENT, from: "retry: method === 'GET'", to: 'retry: true', guard: CLIENT_TEST },
  { name: 'an upload is retried', file: CLIENT, from: "reach('POST', () => fetch(ATTACHMENTS_PATH", to: "reach('GET', () => fetch(ATTACHMENTS_PATH", guard: CLIENT_TEST },
  { name: 'the abort signal is not given to the request', file: CLIENT, from: '}), signal))', to: '}), undefined))', guard: CLIENT_TEST },
  { name: 'an abort counts as the server being unreachable', file: REACH, from: 'return error instanceof TypeError', to: 'return true', guard: CLIENT_TEST },
  { name: 'the backoff does not double', file: REACH, from: 'delay = Math.min(delay * 2, MAX_DELAY_MS)', to: 'delay = Math.min(delay, MAX_DELAY_MS)', guard: CLIENT_TEST },
  { name: 'the backoff has no cap', file: REACH, from: 'delay = Math.min(delay * 2, MAX_DELAY_MS)', to: 'delay *= 2', guard: CLIENT_TEST },
  { name: 'the retry window is a hundred times longer', file: REACH, from: 'clock.now() - started + delay > WINDOW_MS', to: 'clock.now() - started + delay > WINDOW_MS * 100', guard: CLIENT_TEST },
  { name: 'the give-up message is the browser text', file: REACH, from: 'throw new ServerUnreachableError(GAVE_UP_MESSAGE)', to: "throw new ServerUnreachableError('Failed to fetch')", guard: CLIENT_TEST },
  { name: 'an answer does not set the connection online', file: REACH, from: '      const response = await attempt()\n      markOnline()', to: '      const response = await attempt()', guard: CLIENT_TEST },
  { name: 'a retrying request replaces a failed state', file: REACH, from: "if (connection.state !== 'failed') set(", to: 'set(', guard: CLIENT_TEST },
  { name: 'the first request failure does not say retrying', file: REACH, from: '      markRetrying()\n      await clock.wait', to: '      await clock.wait', guard: CLIENT_TEST },
  { name: 'the probe does not clear the failed state', file: REACH, from: '    await fetch(PROBE_PATH)\n    markOnline()', to: '    await fetch(PROBE_PATH)', guard: UI_TEST },
  { name: 'the banner offers Retry while it is still retrying', file: BANNER, from: '{failed && <button', to: '{<button', guard: UI_TEST },
  { name: 'a failed banner is a status, not an alert', file: BANNER, from: "role={failed ? 'alert' : 'status'}", to: 'role="status"', guard: UI_TEST },
  { name: 'Retry does not probe the server', file: BANNER, from: 'onClick={() => { void probeServer() }}', to: 'onClick={() => { void 0 }}', guard: UI_TEST },
  { name: 'the folder browser shows its own text instead of the error message', file: 'apps/web/src/components/FolderBrowser.tsx', from: "const message = error instanceof Error ? error.message : 'The folder could not be listed.'", to: "const message = 'The folder could not be listed.'", guard: UI_TEST },
  { name: 'the app does not render the banner (scenario)', file: 'apps/web/src/components/App.tsx', from: '          <ConnectionBanner />\n', to: '', guard: SCENARIO },
  { name: 'GETs are not retried (scenario)', file: CLIENT, from: "retry: method === 'GET'", to: 'retry: false', guard: SCENARIO },
]

const root = resolve(import.meta.dirname, '../../../..')
const runReal = process.env['RUN_REAL']
const needsRun = BREAKS.some((b) => b.guard.kind === 'scenario') && process.argv.slice(2).length === 0
if (needsRun && runReal === undefined) {
  console.error('set RUN_REAL to the directory printed by launch.sh in real mode, or name the breaks to run')
  process.exit(2)
}
const driver = join(root, '.claude/skills/verify-mishu-web/scripts/drive.ts')

const rebuild = () => spawnSync('bun', ['run', '--cwd', 'apps/web', 'build'], { cwd: root, encoding: 'utf8' })
const built = { web: false }

process.exitCode = await runBreaks({
  repo: root,
  breaks: BREAKS,
  filter: process.argv.slice(2),
  key: (b) => b.guard.target,
  test: (b) => {
    const { guard } = b
    if (guard.kind === 'vitest') {
      const run = spawnSync('bunx', ['vitest', 'run', guard.target], { cwd: root, encoding: 'utf8' })
      const line = /^\s*(?:×|✗|FAIL).*$/m.exec(run.stdout)?.[0]?.trim() ?? ''
      return { red: run.status === 1 && line !== '', line: line.slice(0, 200) }
    }
    const build = rebuild()
    built.web = true
    if (build.status !== 0) return { red: false, line: 'the web build failed, so the break was not tested' }
    const run = spawnSync('node', [driver, runReal ?? '', guard.target], { cwd: root, encoding: 'utf8' })
    const firstFail = /^FAIL .*$/m.exec(run.stdout)?.[0] ?? ''
    return { red: run.status === 1 && firstFail !== '', line: firstFail.slice(0, 200) }
  },
})
if (built.web) rebuild()
