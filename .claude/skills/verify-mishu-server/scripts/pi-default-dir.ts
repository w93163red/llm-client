import { spawn } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { Readable, Writable } from 'node:stream'
import { client, methods, ndJsonStream } from '@agentclientprotocol/sdk'
import { z } from 'zod'

// Starts the Pi agent exactly as Mishu does, with no override of Pi's agent folder, and proves that it reads the user's own ~/.pi/agent: the default model comes from settings.json, the model list from models.json and the login from auth.json. Nothing in the repo names the user's provider.
// Pi's session folder is moved to a scratch folder, and the agent folder is compared before and after, so the run leaves nothing in ~/.pi/agent.
const REPO = resolve(import.meta.dirname, '..', '..', '..', '..')
const AGENT_DIR = join(homedir(), '.pi', 'agent')
const evidence = process.argv[2]
if (evidence === undefined) throw new Error('usage: pi-default-dir.ts <evidence-dir>')
mkdirSync(evidence, { recursive: true })

const Settings = z.object({ defaultProvider: z.string(), defaultModel: z.string() })
const Models = z.object({ providers: z.record(z.string(), z.looseObject({ baseUrl: z.string().optional() })) })

function snapshot(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const path = join(entry.parentPath, entry.name)
      const info = statSync(path)
      return `${path} ${String(info.size)} ${String(info.mtimeMs)}`
    })
    .sort()
}

const lines: string[] = []
let failed = 0
function check(what: string, passed: boolean): void {
  lines.push(`${passed ? 'PASS' : 'FAIL'} ${what}`)
  if (!passed) failed += 1
}

const settings = Settings.parse(JSON.parse(readFileSync(join(AGENT_DIR, 'settings.json'), 'utf8')))
const models = Models.parse(JSON.parse(readFileSync(join(AGENT_DIR, 'models.json'), 'utf8')))
const wanted = `${settings.defaultProvider}/${settings.defaultModel}`
const before = snapshot(AGENT_DIR)

const sessions = join(evidence, 'pi-sessions')
mkdirSync(sessions, { recursive: true })
const work = join(evidence, 'pi-work')
mkdirSync(work, { recursive: true })
const env = { ...process.env, PI_CODING_AGENT_SESSION_DIR: sessions }
Reflect.deleteProperty(env, 'PI_CODING_AGENT_DIR')
const child = spawn(process.execPath, [join(REPO, 'packages', 'pi-agent', 'src', 'main.ts')], { stdio: ['pipe', 'pipe', 'inherit'], env })
const text: string[] = []
const connection = client({ name: 'pi-default-dir' })
  .onNotification(methods.client.session.update, ({ params }) => {
    if (params.update.sessionUpdate === 'agent_message_chunk' && params.update.content.type === 'text') text.push(params.update.content.text)
  })
  .connect(ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout)))

try {
  await connection.agent.request(methods.agent.initialize, { protocolVersion: 1 })
  const created = await connection.agent.request(methods.agent.session.new, { cwd: work, mcpServers: [] })
  const model = created.configOptions?.find((option) => option.category === 'model')
  check(`the session starts on the model settings.json names (${wanted})`, model?.currentValue === wanted)
  const offered = model?.type === 'select' ? model.options.flatMap((entry) => ('group' in entry ? entry.options.map((option) => option.value) : [entry.value])) : []
  check('the model option lists that model', offered.includes(wanted))
  check('every provider models.json describes offers a model in the list', Object.keys(models.providers).every((provider) => offered.some((value) => value.startsWith(`${provider}/`))))
  const answer = await connection.agent.request(methods.agent.session.prompt, { sessionId: created.sessionId, prompt: [{ type: 'text', text: 'Reply with the single word pong.' }] })
  check('a real turn on that model ends end_turn', answer.stopReason === 'end_turn')
  check('and answers pong', text.join('').toLowerCase().includes('pong'))
} finally {
  child.kill()
}

const after = snapshot(AGENT_DIR)
check('~/.pi/agent holds the same files, sizes and times as before the run (nothing was written there)', JSON.stringify(before) === JSON.stringify(after))
check('the session of the turn went to the scratch session folder', readdirSync(sessions, { recursive: true }).some((name) => String(name).endsWith('.jsonl')))

const hosts = Object.values(models.providers).flatMap((provider) => (provider.baseUrl === undefined ? [] : [new URL(provider.baseUrl).host]))
const needles = [settings.defaultProvider, settings.defaultModel, ...hosts]
const repo = spawn('git', ['-C', REPO, 'grep', '-n', '-F', ...needles.flatMap((needle) => ['-e', needle])], { stdio: ['ignore', 'pipe', 'inherit'] })
let found = ''
for await (const chunk of repo.stdout) found += String(chunk)
check('the repo names neither the provider, the model nor the endpoint of the user\'s Pi configuration', found === '')

writeFileSync(join(evidence, 'pi-default-dir-summary.txt'), `${lines.join('\n')}\n`)
console.log(lines.join('\n'))
console.log(`== result: ${String(failed)} failed`)
process.exit(failed === 0 ? 0 : 1)
