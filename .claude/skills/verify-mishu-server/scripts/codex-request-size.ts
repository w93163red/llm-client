import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { LoopbackServer } from '../../../../plugins/acp-runtime/src/loopback.ts'
import type { ToolOutcome } from '../../../../plugins/agent-comms/src/comms.ts'
import { createCommsServer } from '../../../../plugins/agent-comms/src/tools.ts'
import type { CommsTools } from '../../../../plugins/agent-comms/src/tools.ts'
import { VerifyServer } from '../../../../scripts/verify/server.ts'

interface Variant {
  readonly name: string
  readonly userConfig: boolean
  readonly comms: boolean
}

interface Part {
  readonly kind: string
  readonly tokens: number
}

interface Measured {
  readonly name: string
  readonly total: number
  readonly mcpToolsInRequest: boolean
  readonly parts: readonly Part[]
}

interface Tokenizer {
  readonly encode: (text: string) => readonly number[]
}

const repo = resolve(import.meta.dirname, '../../../..')
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-')
const scratch = join(repo, '.scratch/codex-request-size', stamp)
const tokenizerDir = join(repo, '.scratch/tokenizer')
const VARIANTS: readonly Variant[] = [
  { name: 'mishu with your Codex setup', userConfig: true, comms: true },
  { name: 'mishu, agent comms off, your Codex setup', userConfig: true, comms: false },
  { name: 'mishu, agent comms off, empty Codex setup', userConfig: false, comms: false },
]

async function loadTokenizer(): Promise<Tokenizer> {
  const lite = join(tokenizerDir, 'node_modules/js-tiktoken/dist/lite.js')
  const ranks = join(tokenizerDir, 'node_modules/js-tiktoken/dist/ranks/o200k_base.js')
  if (!existsSync(lite)) {
    console.error(`install the tokenizer first: mkdir -p ${tokenizerDir} && echo '{}' > ${tokenizerDir}/package.json && bun add --cwd ${tokenizerDir} js-tiktoken`)
    process.exit(2)
  }
  const { Tiktoken } = (await import(pathToFileURL(lite).href)) as { Tiktoken: new (ranks: unknown) => Tokenizer }
  const { default: table } = (await import(pathToFileURL(ranks).href)) as { default: unknown }
  return new Tiktoken(table)
}

function codexHomeFor(variant: Variant, dir: string, captureUrl: string): string {
  const home = join(dir, 'codex-home')
  mkdirSync(home, { recursive: true })
  const real = join(homedir(), '.codex')
  const own = variant.userConfig && existsSync(join(real, 'config.toml')) ? readFileSync(join(real, 'config.toml'), 'utf8').replace(/^notify\s*=.*$/gm, '') : ''
  const provider = `\n[model_providers.capture]\nname = "capture"\nbase_url = "${captureUrl}"\nwire_api = "responses"\nrequires_openai_auth = false\nsupports_websockets = false\nrequest_max_retries = 0\nstream_max_retries = 0\n`
  writeFileSync(join(home, 'config.toml'), `model_provider = "capture"\n${own}${provider}`)
  if (variant.userConfig) {
    if (existsSync(join(real, 'AGENTS.md'))) cpSync(join(real, 'AGENTS.md'), join(home, 'AGENTS.md'))
    for (const name of ['skills', 'plugins']) if (existsSync(join(real, name))) symlinkSync(join(real, name), join(home, name))
  }
  return home
}

async function firstRequestOf(variant: Variant, index: number, tokenizer: Tokenizer): Promise<Measured> {
  const dir = join(scratch, `variant-${String(index + 1)}`)
  mkdirSync(dir, { recursive: true })
  const bodies: string[] = []
  const capture = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      bodies.push(Buffer.concat(chunks).toString('utf8'))
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'capture only', type: 'invalid_request_error', code: 'capture' } }))
    })
  })
  await new Promise<void>((done) => capture.listen(0, '127.0.0.1', done))
  const port = (capture.address() as AddressInfo).port
  const server = new VerifyServer({
    repo,
    dataDir: join(dir, 'data'),
    log: join(dir, 'server.log'),
    env: { CODEX_HOME: codexHomeFor(variant, dir, `http://127.0.0.1:${String(port)}/v1`) },
  })
  try {
    await server.start()
    const call = async (method: string, path: string, body?: unknown): Promise<unknown> => {
      const response = await fetch(`${server.url}${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
      return response.json().catch(() => null)
    }
    if (!variant.comms) await call('POST', '/api/plugins/agent-comms/disable', { cascade: true })
    const work = join(dir, 'work')
    mkdirSync(work, { recursive: true })
    const session = (await call('POST', '/api/sessions', { agent: 'codex', cwd: work })) as { id: string }
    await call('POST', `/api/sessions/${session.id}/prompt`, { text: 'test' })
    for (let attempt = 0; attempt < 300 && bodies.length === 0; attempt++) await new Promise((done) => setTimeout(done, 100))
  } finally {
    await server.stop()
    capture.close()
  }
  const raw = [...bodies].sort((a, b) => b.length - a.length)[0]
  if (raw === undefined) throw new Error(`Codex sent no request for "${variant.name}"; see ${join(dir, 'server.log')}`)
  writeFileSync(join(dir, 'request.json'), raw)
  return measure(variant.name, raw, tokenizer)
}

const PART_KINDS: readonly (readonly [string, string])[] = [
  ['<skills_instructions>', 'skills list'],
  ['<permissions', 'permissions'],
  ['<collaboration_mode>', 'collaboration mode'],
  ['<multi_agent', 'multi-agent notes'],
  ['# AGENTS.md', 'AGENTS.md'],
  ['<environment_context>', 'environment'],
  ['You are Codex', 'Codex base instructions'],
]

function measure(name: string, raw: string, tokenizer: Tokenizer): Measured {
  const count = (value: unknown) => tokenizer.encode(typeof value === 'string' ? value : JSON.stringify(value)).length
  const body = JSON.parse(raw) as { input: { type: string; tools?: unknown; content?: { text?: string }[] }[] }
  const parts = new Map<string, number>()
  const add = (kind: string, tokens: number) => parts.set(kind, (parts.get(kind) ?? 0) + tokens)
  for (const item of body.input) {
    if (item.type === 'additional_tools') add('tool declarations', count(item))
    for (const part of item.content ?? []) {
      const text = part.text ?? ''
      add(PART_KINDS.find(([prefix]) => text.startsWith(prefix))?.[1] ?? 'your message and other', count(part))
    }
  }
  return {
    name,
    total: count(body),
    mcpToolsInRequest: raw.includes('mcp__mishu-agent-comms') || raw.includes('"handoff"'),
    parts: [...parts].map(([kind, tokens]) => ({ kind, tokens })).sort((a, b) => b.tokens - a.tokens),
  }
}

const NOT_CALLED: ToolOutcome = { ok: false, text: 'this server only lists its tools' }

const declarationsOnly: CommsTools = {
  handoff: () => Promise.resolve(NOT_CALLED),
  assign: () => Promise.resolve(NOT_CALLED),
  sendMessage: () => Promise.resolve(NOT_CALLED),
  listAgents: () => NOT_CALLED,
  refuseUnlessRunning: () => undefined,
}

async function commsToolTokens(tokenizer: Tokenizer): Promise<number> {
  const loopback = await LoopbackServer.start((id) => createCommsServer(declarationsOnly, id))
  const client = new Client({ name: 'codex-request-size', version: '0.0.0' })
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(loopback.urlFor('size'))))
    return tokenizer.encode(JSON.stringify((await client.listTools()).tools)).length
  } finally {
    await client.close()
    await loopback.close()
  }
}

const tokenizer = await loadTokenizer()
const measured: Measured[] = []
for (const [index, variant] of VARIANTS.entries()) {
  measured.push(await firstRequestOf(variant, index, tokenizer))
  const last = measured.at(-1)
  if (last) console.log(`${last.name}: ${String(last.total)} tokens, Mishu tools in the request: ${String(last.mcpToolsInRequest)}`)
}
const comms = await commsToolTokens(tokenizer)
console.log(`the four agent-comms tool declarations alone: ${String(comms)} tokens`)
for (const run of measured) console.log(`\n${run.name}\n${run.parts.map((part) => `  ${String(part.tokens).padStart(6)}  ${part.kind}`).join('\n')}`)

const evidence = join(process.env['MISHU_VERIFY_EVIDENCE_ROOT'] ?? join(spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: repo, encoding: 'utf8' }).stdout.trim(), '../.work/verify-evidence/server'), `codex-request-size-${stamp}`)
mkdirSync(evidence, { recursive: true })
writeFileSync(join(evidence, 'sizes.json'), `${JSON.stringify({ tokenizer: 'o200k_base', commsToolTokens: comms, runs: measured }, null, 2)}\n`)
console.log(`\nnumbers saved to ${join(evidence, 'sizes.json')}; the raw requests stay in ${scratch}`)
