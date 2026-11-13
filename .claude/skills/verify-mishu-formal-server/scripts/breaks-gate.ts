import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { runBreaks } from '../../../../scripts/verify/breaks.ts'
import type { Break } from '../../../../scripts/verify/breaks.ts'

const GATE = 'apps/server/src/auth/gate.ts'
const SERVER = 'apps/server/src/server.ts'
const PROP = 'scripts/verify/formal/server/gate.prop.ts'

const BREAKS: readonly Break[] = [
  { name: 'the Host check is skipped', file: GATE, from: "if (hostRefusal !== null) return { kind: 'forbidden', reason: hostRefusal }", to: '', },
  { name: 'the Origin check is skipped', file: GATE, from: "if (originRefusal !== null) return { kind: 'forbidden', reason: originRefusal }", to: '' },
  { name: 'loopback names are refused in public mode', file: GATE, from: 'if (publicOrigins.length === 0 || LOOPBACK_NAMES.has(hostUrl.hostname)) return null', to: 'if (publicOrigins.length === 0) return null' },
  { name: 'the port is left out of the host key', file: GATE, from: "const port = url.port === '' || url.port === '80' || url.port === '443' ? '' : `:${url.port}`", to: "const port = ''" },
  { name: 'X-Forwarded-Proto is believed from any peer', file: GATE, from: "if (!trusted.trusts(facts.peer)) return 'http'", to: '' },
  { name: 'X-Forwarded-For is believed from any peer', file: GATE, from: 'if (!trusted.trusts(peer)) return clientKey(peer)', to: '' },
  { name: 'every cookie value is a session', file: GATE, from: 'policy.validSession(token)', to: 'true' },
  { name: 'the cookie name ignores the secure flag', file: GATE, from: 'return secure ? `__Host-${SESSION_COOKIE}`', to: 'return false ? `__Host-${SESSION_COOKIE}`' },
  { name: 'the API redirects to the login page', file: GATE, from: "&& !facts.path.startsWith('/api/') && (facts.accept", to: "&& (facts.accept" },
  { name: 'every path under /login is public', file: GATE, from: "if (path === '/login') return read", to: "if (path.startsWith('/login')) return read" },
  { name: 'logout is a GET', file: GATE, from: "if (path === '/api/auth/logout') return method === 'POST' ? 'logout' : null", to: "if (path === '/api/auth/logout') return 'logout'" },
  { name: 'the gate is not applied to requests', file: SERVER, from: 'const dispatched = gate ? gate.handle(req, res).then((answered) => (answered ? undefined : route())) : route()', to: 'const dispatched = route()' },
]

const root = resolve(import.meta.dirname, '../../../..')

process.exitCode = await runBreaks({
  repo: root,
  breaks: BREAKS,
  filter: process.argv.slice(2),
  key: () => PROP,
  test: () => {
    const run = spawnSync('npx', ['vitest', 'run', '--config', 'scripts/verify/formal/server/vitest.config.ts', PROP], { cwd: root, encoding: 'utf8' })
    const line = /^\s*(?:×|✗|FAIL).*$/m.exec(run.stdout)?.[0]?.trim() ?? ''
    return { red: run.status !== 0, line }
  },
})
