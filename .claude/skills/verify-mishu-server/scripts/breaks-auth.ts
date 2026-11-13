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
  { name: 'terminals open without a sign-in', file: SERVER, from: "return gate?.isAuthenticated(req) === true ? null : 'sign in first'", to: 'return null', guard: API_TEST },
  { name: 'the folder list is open to anyone', file: SERVER, from: 'gate ? gate.isAuthenticated(req) : loopbackRejection(req) === null', to: 'true', guard: API_TEST },
  { name: 'a bind beyond loopback needs no password', file: 'apps/server/src/bind-policy.ts', from: 'return !facts.hasPassword && !facts.openNetwork && !isLoopbackBind(facts.host)', to: 'return false', guard: API_TEST },
  { name: 'the login page can be framed', file: INDEX, from: "res.setHeader('x-frame-options', 'DENY')", to: '', guard: API_TEST },
  { name: 'every password matches', file: 'apps/server/src/auth/password.ts', from: 'return timingSafeEqual(key, parsed.key)', to: 'return true', guard: UNIT_TEST },
  { name: 'a hash is made without a salt', file: 'apps/server/src/auth/password.ts', from: 'const salt = randomBytes(SALT_BYTES)', to: 'const salt = Buffer.alloc(SALT_BYTES)', guard: UNIT_TEST },
  { name: 'a short password is accepted', file: 'apps/server/src/auth/config.ts', from: 'plain.length < MIN_PASSWORD_LENGTH', to: 'false', guard: UNIT_TEST },
  { name: 'the right-most forwarded address is not the client', file: 'apps/server/src/auth/gate.ts', from: 'for (let i = hops.length - 1; i >= 0; i--) {', to: 'for (let i = 0; i < hops.length; i++) {', guard: UNIT_TEST },
  { name: 'the limiter never forgets', file: 'apps/server/src/auth/limiter.ts', from: 'while (times.length > 0 && (times[0] ?? 0) <= now - WINDOW_MS)', to: 'while (false as boolean)', guard: UNIT_TEST },
]

const root = resolve(import.meta.dirname, '../../../..')

process.exitCode = await runBreaks({
  repo: root,
  breaks: BREAKS,
  filter: process.argv.slice(2),
  key: (b) => b.guard,
  test: (b) => {
    const run = spawnSync('npx', ['vitest', 'run', b.guard], { cwd: root, encoding: 'utf8' })
    const line = /^\s*(?:×|✗|FAIL).*$/m.exec(run.stdout)?.[0]?.trim() ?? ''
    return { red: run.status !== 0, line }
  },
})
