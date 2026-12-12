import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { runBreaks } from '../../../../scripts/verify/breaks.ts'
import type { Break as BaseBreak } from '../../../../scripts/verify/breaks.ts'

interface Break extends BaseBreak {
  readonly guard: string
}

const INDEX = 'apps/server/src/auth/index.ts'
const SERVER = 'apps/server/src/server.ts'
const API_TEST = 'apps/server/test/auth.test.ts'
const UNIT_TEST = 'apps/server/test/auth-units.test.ts'
const PACKAGE_TEST = 'test/package.test.ts'

const BREAKS: readonly Break[] = [
  { name: 'a guess is counted only after it fails', file: INDEX, from: '    this.#limiter.record(context.client)\n', to: '', guard: API_TEST },
  { name: 'logout does not revoke the session', file: INDEX, from: 'if (verdict.context.token !== undefined) this.#sessions.revoke(verdict.context.token)', to: '', guard: API_TEST },
  { name: 'sessions never expire', file: 'apps/server/src/auth/sessions.ts', from: 'if (expires <= this.#now()) {', to: 'if (false as boolean) {', guard: API_TEST },
  { name: 'the cookie is readable by scripts', file: INDEX, from: 'Path=/; HttpOnly; SameSite=Strict', to: 'Path=/; SameSite=Strict', guard: API_TEST },
  { name: 'the cookie is SameSite=Lax', file: INDEX, from: 'SameSite=Strict', to: 'SameSite=Lax', guard: API_TEST },
  { name: 'the cookie is never Secure', file: INDEX, from: "${context.secure ? '; Secure' : ''}", to: '', guard: API_TEST },
  { name: 'the redirect target is not checked', file: INDEX, from: "to: safeTarget(form.get('to'))", to: "to: form.get('to') ?? '/'", guard: API_TEST },
  { name: 'a websocket upgrade skips the gate', file: SERVER, from: "if (verdict !== undefined && verdict.kind !== 'allow') {", to: 'if (false as boolean) {', guard: API_TEST },
  { name: 'adding a plugin from a folder is allowed from afar', file: SERVER, from: 'if (loopbackRejection(req) !== null) throw new HttpError(\'forbidden\', \'adding a plugin', to: 'if (false as boolean) throw new HttpError(\'forbidden\', \'adding a plugin', guard: API_TEST },
  { name: 'the folder list is open to anyone', file: SERVER, from: 'gate ? gate.isAuthenticated(req) : openNetwork || loopbackRejection(req) === null', to: 'true', guard: API_TEST },
  { name: 'open-network mode does not make a LAN request an operator', file: SERVER, from: 'gate ? gate.isAuthenticated(req) : openNetwork || loopbackRejection(req) === null', to: 'gate ? gate.isAuthenticated(req) : loopbackRejection(req) === null', guard: API_TEST },
  { name: 'open-network mode needs no public URL', file: 'apps/server/src/bind-policy.ts', from: 'facts.openNetwork && facts.publicUrls > 0', to: 'facts.openNetwork', guard: API_TEST },
  { name: 'open-network mode is on without MISHU_AUTH=none', file: 'apps/server/src/bind-policy.ts', from: 'facts.openNetwork && facts.publicUrls > 0', to: 'facts.publicUrls > 0', guard: API_TEST },
  { name: 'open-network mode leaves the terminals closed', file: 'apps/server/src/bind-policy.ts', from: "  if (facts.openNetwork) return 'open-network'\n", to: '', guard: API_TEST },
  { name: 'a terminal in open-network mode still needs a request from this machine', file: SERVER, from: "      case 'signed-in-only':\n      case 'open-network':\n        return null", to: "      case 'signed-in-only':\n        return null\n      case 'open-network':\n        return loopbackRejection(req)", guard: API_TEST },
  { name: 'a bind beyond loopback needs no password', file: 'apps/server/src/bind-policy.ts', from: 'if (facts.hasPassword || isLoopbackBind(facts.host)) return null', to: 'return null', guard: API_TEST },
  { name: 'the login page can be framed', file: INDEX, from: "res.setHeader('x-frame-options', 'DENY')", to: '', guard: API_TEST },
  { name: 'every password matches', file: 'apps/server/src/auth/password.ts', from: 'return timingSafeEqual(key, parsed.key)', to: 'return true', guard: UNIT_TEST },
  { name: 'a hash is made without a salt', file: 'apps/server/src/auth/password.ts', from: 'const salt = randomBytes(SALT_BYTES)', to: 'const salt = Buffer.alloc(SALT_BYTES)', guard: UNIT_TEST },
  { name: 'a short password is accepted', file: 'apps/server/src/auth/config.ts', from: 'plain.length < MIN_PASSWORD_LENGTH', to: 'false', guard: UNIT_TEST },
  { name: 'the right-most forwarded address is not the client', file: 'apps/server/src/auth/gate.ts', from: 'for (let i = hops.length - 1; i >= 0; i--) {', to: 'for (let i = 0; i < hops.length; i++) {', guard: UNIT_TEST },
  { name: 'the limiter never forgets', file: 'apps/server/src/auth/limiter.ts', from: 'while (times.length > 0 && (times[0] ?? 0) <= now - WINDOW_MS)', to: 'while (false as boolean)', guard: UNIT_TEST },
  { name: 'a server with no password answers any Host', file: 'apps/server/src/server.ts', from: "(gate ? null : hostAndOriginProblem(req.headers.host, req.headers.origin, hostRules))", to: 'null', guard: API_TEST },
  { name: 'a body of any content type is read as JSON', file: 'apps/server/src/http.ts', from: "if (text !== '' && !/^application", to: "if (false as boolean && !/^application", guard: API_TEST },
  { name: 'a proxied request counts as a local one', file: 'apps/server/src/loopback.ts', from: 'if (proxied !== undefined) return', to: 'if (false as boolean) return', guard: API_TEST },
  { name: 'a sign-out leaves the event streams open', file: INDEX, from: 'for (const socket of this.#streams.get(digest) ?? []) socket.destroy()', to: '', guard: API_TEST },
  { name: 'only the first cookie of the name is tried', file: 'apps/server/src/auth/gate.ts', from: 'const live = offered.find(', to: 'const live = offered.slice(0, 1).find(', guard: API_TEST },
  { name: 'the agent gets the server password', file: 'plugins/acp-runtime/src/agents.ts', from: ' && !SERVER_SECRETS.includes(name)', to: '', guard: 'plugins/acp-runtime/test/child-env.test.ts' },
  { name: 'the first X-Forwarded-Proto value counts', file: 'apps/server/src/auth/gate.ts', from: ".split(',').at(-1)?.trim().toLowerCase()\n  return nearest", to: ".split(',')[0]?.trim().toLowerCase()\n  return nearest", guard: UNIT_TEST },
  { name: 'every signed-in address escapes the all-clients limit', file: 'apps/server/src/auth/limiter.ts', from: '&& !this.#known.has(client)', to: '', guard: UNIT_TEST },
  { name: 'a non-ASCII redirect target is kept', file: 'apps/server/src/auth/gate.ts', from: '[\\x20-\\x5b\\x5d-\\x7e]*', to: '[^\\\\]*', guard: UNIT_TEST },
  { name: 'the unit runs as root', file: 'scripts/package/deb.ts', from: 'User=%i\nExecStart', to: 'User=root\nExecStart', guard: PACKAGE_TEST },
  { name: 'the unit drops NoNewPrivileges', file: 'scripts/package/deb.ts', from: "  'NoNewPrivileges=yes',\n", to: '', guard: PACKAGE_TEST },
  { name: 'the unit hides the home folder from agents', file: 'scripts/package/deb.ts', from: "  'ProtectHostname=yes',\n", to: "  'ProtectHostname=yes',\n  'ProtectHome=yes',\n", guard: PACKAGE_TEST },
  { name: 'the example asks for a plain password', file: 'scripts/package/deb.ts', from: 'MISHU_HASHED_PASSWORD=\n#', to: 'MISHU_PASSWORD=\n#', guard: PACKAGE_TEST },
  { name: 'the launcher does not follow the /usr/bin link', file: 'scripts/package/package.ts', from: '$(readlink -f "$0")', to: '$0', guard: PACKAGE_TEST },
  { name: 'the unit starts without a password', file: 'scripts/package/deb.ts', from: 'Environment=MISHU_REQUIRE_PASSWORD=1\n', to: '', guard: PACKAGE_TEST },
  { name: 'a missing password is not refused when the unit asks for one', file: 'apps/server/src/auth/config.ts', from: "env['MISHU_REQUIRE_PASSWORD'] === '1'", to: 'false', guard: UNIT_TEST },
  { name: 'the unit restarts for a configuration error', file: 'scripts/package/deb.ts', from: 'RestartPreventExitStatus=2 3\n', to: '', guard: PACKAGE_TEST },
  { name: 'root is allowed to run the server', file: 'apps/server/src/config.ts', from: "if (uid !== 0 || env['MISHU_ALLOW_ROOT'] === '1') return null", to: 'return null', guard: UNIT_TEST },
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
    return { red: run.status !== 0, line }
  },
})
