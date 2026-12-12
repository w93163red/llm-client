import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { runBreaks } from '../../../../scripts/verify/breaks.ts'
import type { Break } from '../../../../scripts/verify/breaks.ts'

const TEST = 'apps/web/test/sign-in.test.tsx'
const CLIENT = 'apps/web/src/api/client.ts'

const BREAKS: readonly Break[] = [
  { name: 'a 401 does not end the session', file: CLIENT, from: "failure.data.error.code === 'unauthorized' && path !== LOGIN_CHECK_PATH", to: 'false' },
  { name: 'every error ends the session', file: CLIENT, from: "failure.success && failure.data.error.code === 'unauthorized' && path !== LOGIN_CHECK_PATH", to: 'failure.success' },
  { name: 'a closed event stream does not ask the server about the session', file: CLIENT, from: "          void checkSession()\n", to: '' },
  { name: 'the sign out button always shows', file: 'apps/web/src/components/App.tsx', from: '{...(auth.required ? { onSignOut: auth.signOut } : {})}', to: '{...{ onSignOut: auth.signOut }}' },
  { name: 'sign out stays on the page', file: 'apps/web/src/state/useAuth.ts', from: "() => { window.location.assign('/login') },\n      () => { window.location.assign('/login') },", to: '() => undefined,\n      () => undefined,' },
  { name: 'the way back is dropped from the sign-in link', file: 'apps/web/src/components/SessionEnded.tsx', from: "to: `${location.pathname}${location.search}`", to: "to: '/'" },
  { name: 'the notice is not shown', file: 'apps/web/src/components/App.tsx', from: '{sessionEnded && <SessionEnded />}', to: '' },
  { name: 'the mock never ends the session', file: 'apps/web/src/api/mock.ts', from: 'if (auth.expireAfterMs !== undefined) clock.later(auth.expireAfterMs, reportSessionEnded)', to: '' },
]

const root = resolve(import.meta.dirname, '../../../..')

process.exitCode = await runBreaks({
  repo: root,
  breaks: BREAKS,
  filter: process.argv.slice(2),
  key: () => TEST,
  test: () => {
    const run = spawnSync('bunx', ['vitest', 'run', TEST], { cwd: root, encoding: 'utf8' })
    const line = /^\s*(?:×|✗|FAIL).*$/m.exec(run.stdout)?.[0]?.trim() ?? ''
    return { red: run.status !== 0, line }
  },
})
