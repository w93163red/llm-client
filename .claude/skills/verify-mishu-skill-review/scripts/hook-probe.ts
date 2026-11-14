import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { methods } from '@agentclientprotocol/sdk'
import { Adapter } from '../../../../plugins/acp-runtime/src/adapter.ts'
import { builtinEntries, childEnv } from '../../../../plugins/acp-runtime/src/agents.ts'
import { isolationEnv } from '../../../../scripts/verify/isolation.ts'

if (process.env['MISHU_REAL_REVIEW'] !== '1') {
  console.error('refusing to start a real turn: set MISHU_REAL_REVIEW=1 (this spends the user\'s Claude quota)')
  process.exit(2)
}

const [baseArg] = process.argv.slice(2)
if (baseArg === undefined) {
  console.error('usage: hook-probe.ts NEW_SCRATCH_DIR')
  process.exit(2)
}

const base = resolve(baseArg)
if (existsSync(base)) {
  console.error(`${base} already exists; pass a new folder`)
  process.exit(2)
}
const home = join(base, 'home')
const work = join(base, 'work')
const probe = join(base, 'stop-probe.jsonl')
const hook = join(base, 'stop-hook.sh')
const SEEN_VARS = ['TERM_PROGRAM', 'ITERM_SESSION_ID', 'CLAUDE_CODE_SESSION_ATTENDED', 'CLAUDE_SKILL_REVIEW']
const TURN_WAIT_MS = 240_000

mkdirSync(join(home, '.claude'), { recursive: true })
mkdirSync(work, { recursive: true })
const format = SEEN_VARS.map((name) => `"${name}":"%s"`).join(',')
const values = SEEN_VARS.map((name) => `"\${${name}:-}"`).join(' ')
writeFileSync(hook, `#!/bin/sh\nprintf '{"hook":"%s","seen":{${format}}}\\n' "$1" ${values} >> '${probe}'\ncat > /dev/null\n`)
chmodSync(hook, 0o755)
writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ hooks: Object.fromEntries(['SessionStart', 'Stop'].map((event) => [event, [{ hooks: [{ type: 'command', command: `${hook} ${event}` }] }]])) }))

const keychains = join(homedir(), 'Library', 'Keychains')
if (existsSync(keychains)) {
  mkdirSync(join(home, 'Library'), { recursive: true })
  symlinkSync(keychains, join(home, 'Library', 'Keychains'))
}

const entry = builtinEntries({}, process.cwd()).find((candidate) => candidate.id === 'claude')
if (entry === undefined) throw new Error('no claude agent entry')
const env = childEnv(entry, { ...process.env, ...isolationEnv(base) })
const adapter = await Adapter.start(entry, env)
try {
  const created = await adapter.agent.request(methods.agent.session.new, { cwd: work, mcpServers: [] })
  adapter.register(created.sessionId, { onUpdate: () => undefined, onPermission: () => Promise.resolve({ outcome: { outcome: 'cancelled' } }) })
  const turn = adapter.agent.request(methods.agent.session.prompt, { sessionId: created.sessionId, prompt: [{ type: 'text', text: 'Reply with the single word ok. Use no tools.' }] })
  const timeout = new Promise<never>((_, reject) => setTimeout(() => { reject(new Error(`no answer within ${String(TURN_WAIT_MS)} ms`)) }, TURN_WAIT_MS))
  const outcome = await Promise.race([turn, timeout]).then(
    (result) => result.stopReason,
    (error: unknown) => `no turn: ${error instanceof Error ? error.message : String(error)}`,
  )
  await new Promise((resolveWait) => setTimeout(resolveWait, 1500))
  const runs = existsSync(probe) ? readFileSync(probe, 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as { hook: string }) : []
  const count = (event: string): number => runs.filter((run) => run.hook === event).length
  console.log(JSON.stringify({ agent: 'claude', turn: outcome, sessionStartRuns: count('SessionStart'), stopRuns: count('Stop'), runs }))
} finally {
  await adapter.close()
}
