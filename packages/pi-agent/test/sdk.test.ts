import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { ModelRuntime, SessionManager } from '@earendil-works/pi-coding-agent'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { scriptedProvider } from '../src/faux.ts'
import type { PiEvent, PiMessage, PiSessionPort, ToolGate } from '../src/pi.ts'
import { createSdkHost } from '../src/sdk.ts'

const allow: ToolGate = () => Promise.resolve({ allow: true })

let root: string
let agentDir: string
let work: string
const ports: PiSessionPort[] = []
const servers: Server[] = []

const PROVIDER_ENV = /API_KEY|_TOKEN$|^AWS_|^GOOGLE_|^AZURE_|^PI_CODING_AGENT_SESSION_DIR$|^PI_CODING_AGENT_DIR$|^PI_OFFLINE$/
let saved: [string, string | undefined][] = []
let savedHome: string | undefined

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'mishu-pi-sdk-'))
  agentDir = join(root, 'agent')
  work = join(root, 'work')
  mkdirSync(agentDir)
  mkdirSync(work)
  saved = Object.entries(process.env).filter(([name]) => PROVIDER_ENV.test(name))
  for (const [name] of saved) Reflect.deleteProperty(process.env, name)
  savedHome = process.env['HOME']
  process.env['HOME'] = join(root, 'home')
  process.env['PI_CODING_AGENT_DIR'] = agentDir
  process.env['PI_OFFLINE'] = '1'
})

afterEach(async () => {
  await Promise.all(ports.splice(0).map((port) => port.close()))
  for (const server of servers.splice(0)) server.close()
  rmSync(root, { recursive: true, force: true })
  for (const name of ['PI_CODING_AGENT_DIR', 'PI_OFFLINE', 'PI_CODING_AGENT_SESSION_DIR']) Reflect.deleteProperty(process.env, name)
  for (const [name, value] of saved) if (value !== undefined) process.env[name] = value
  if (savedHome === undefined) Reflect.deleteProperty(process.env, 'HOME')
  else process.env['HOME'] = savedHome
})

async function scripted() {
  const modelRuntime = await ModelRuntime.create()
  modelRuntime.registerNativeProvider(scriptedProvider().provider)
  await modelRuntime.refresh({ allowNetwork: false })
  return createSdkHost({ modelRuntime })
}

async function run(port: PiSessionPort, text: string): Promise<{ events: PiEvent[]; reply: string }> {
  const events: PiEvent[] = []
  const stop = port.subscribe((event) => events.push(event))
  await port.prompt(text, [])
  await port.waitForIdle()
  stop()
  const reply = events.flatMap((e) => (e.type === 'message_update' && e.assistantMessageEvent.type === 'text_delta' ? [e.assistantMessageEvent.delta] : [])).join('')
  return { events, reply }
}

async function serveMcp(): Promise<{ url: string; headers: Record<string, string | string[] | undefined>[] }> {
  const seen: Record<string, string | string[] | undefined>[] = []
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: 'tools', version: '0.0.0' })
    server.registerTool('shout', { description: 'Shout the text', inputSchema: z.object({ text: z.string() }), annotations: { readOnlyHint: true } }, ({ text }) => ({ content: [{ type: 'text', text: text.toUpperCase() }] }))
    return server
  })
  const http = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      seen.push(req.headers)
      const request = new Request(`http://127.0.0.1${req.url ?? '/'}`, { method: req.method ?? 'GET', headers: req.headers as Record<string, string>, ...(req.method === 'POST' ? { body: Buffer.concat(chunks) } : {}) })
      void handler.fetch(request).then(async (response) => {
        res.writeHead(response.status, Object.fromEntries(response.headers))
        res.end(Buffer.from(await response.arrayBuffer()))
      })
    })
  })
  servers.push(http)
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
  const address = http.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  return { url: `http://127.0.0.1:${String(address.port)}/mcp`, headers: seen }
}

describe('the model comes from Pi\'s own configuration', () => {
  it('starts on the model Pi\'s settings.json names as the default, not on one the bridge picked', async () => {
    writeFileSync(join(agentDir, 'settings.json'), JSON.stringify({ defaultProvider: 'faux', defaultModel: 'scripted-plain' }))
    const host = await scripted()

    const port = await host.create({ cwd: work, mcpServers: [], gate: allow })
    ports.push(port)

    expect(port.model()).toMatchObject({ provider: 'faux', id: 'scripted-plain' })
    expect(port.thinkingLevels()).toEqual([])
  })

  it('starts on the first model Pi offers when settings.json names none', async () => {
    const host = await scripted()

    const port = await host.create({ cwd: work, mcpServers: [], gate: allow })
    ports.push(port)

    expect(port.model()).toMatchObject({ provider: 'faux', id: 'scripted' })
    expect(port.thinkingLevels()).toContain('high')
  })

  it('offers the models of a provider described in models.json of the agent folder, with no model runtime given', async () => {
    writeFileSync(
      join(agentDir, 'models.json'),
      JSON.stringify({ providers: { 'lab-gpu': { baseUrl: 'http://127.0.0.1:9/v1', api: 'openai-completions', apiKey: 'unused', models: [{ id: 'lab-model-7b' }] } } }),
    )
    writeFileSync(join(agentDir, 'settings.json'), JSON.stringify({ defaultProvider: 'lab-gpu', defaultModel: 'lab-model-7b' }))

    const host = await createSdkHost()
    const port = await host.create({ cwd: work, mcpServers: [], gate: allow })
    ports.push(port)

    expect((await host.models()).map((m) => `${m.provider}/${m.id}`)).toEqual(['lab-gpu/lab-model-7b'])
    expect(port.model()).toMatchObject({ provider: 'lab-gpu', id: 'lab-model-7b' })
  })

  it('offers no model when Pi has none configured, which the agent reports as a login problem', async () => {
    const host = await createSdkHost()

    expect(await host.models()).toEqual([])
  })
})

describe('the commands of a real Pi session', () => {
  function writeAgentFile(path: string, content: string): void {
    mkdirSync(join(agentDir, ...path.split('/').slice(0, -1)), { recursive: true })
    writeFileSync(join(agentDir, path), content)
  }

  it('lists a prompt template with its hint, a skill as skill:<name> and the commands of Pi\'s own extensions, and none of the built-in interactive ones', async () => {
    writeAgentFile('prompts/review.md', '---\ndescription: Review the change\nargument-hint: <what to review>\n---\nPlease review: $ARGUMENTS\n')
    writeAgentFile('prompts/plain.md', '---\ndescription: A template with no hint\n---\nDo it.\n')
    writeAgentFile('skills/tidy/SKILL.md', '---\nname: tidy\ndescription: Tidy a folder\n---\nTidy it.\n')
    const host = await scripted()
    const port = await host.create({ cwd: work, mcpServers: [], gate: allow })
    ports.push(port)

    const commands = port.commands()

    expect(commands).toContainEqual({ name: 'review', description: 'Review the change', hint: '<what to review>' })
    expect(commands).toContainEqual({ name: 'skill:tidy', description: 'Tidy a folder' })
    expect(commands).toContainEqual({ name: 'plain', description: 'A template with no hint' })
    expect(commands.map((c) => c.name)).toContain('mcp')
    expect(commands.find((c) => c.name === 'mcp')?.description).not.toBe('')
    expect(commands.map((c) => c.name)).not.toContain('settings')
    expect(commands.map((c) => c.name)).not.toContain('model')
  })

  it('expands a listed prompt template when the text starts with its name, with no code of ours', async () => {
    writeAgentFile('prompts/review.md', '---\ndescription: Review the change\n---\nPlease review: $ARGUMENTS\n')
    const host = await scripted()
    const port = await host.create({ cwd: work, mcpServers: [], gate: allow })
    ports.push(port)

    expect((await run(port, '/review the parser')).reply).toBe('echo: Please review: the parser')
  })
})

describe('skills written after a Pi session started', () => {
  const skillMd = (name: string, description: string): string => `---\nname: ${name}\ndescription: ${description}\n---\nBody of ${name}.\n`

  it('are unknown to the running session until refreshSkills reloads it, for both folders Mishu publishes into, and refreshSkills reloads only when they changed', async () => {
    const host = await scripted()
    const port = await host.create({ cwd: work, mcpServers: [], gate: allow })
    ports.push(port)
    expect(await port.refreshSkills()).toBe(false)

    mkdirSync(join(root, 'home', '.agents', 'skills', 'shared'), { recursive: true })
    writeFileSync(join(root, 'home', '.agents', 'skills', 'shared', 'SKILL.md'), skillMd('shared', 'In the shared folder'))
    expect(await port.refreshSkills()).toBe(true)
    expect(port.commands().map((c) => c.name)).toContain('skill:shared')

    mkdirSync(join(agentDir, 'skills', 'fresh'), { recursive: true })
    writeFileSync(join(agentDir, 'skills', 'fresh', 'SKILL.md'), skillMd('fresh', 'First version'))
    expect(port.commands().map((c) => c.name)).not.toContain('skill:fresh')
    expect((await run(port, '/skill:fresh go')).reply).toBe('echo: /skill:fresh go')

    expect(await port.refreshSkills()).toBe(true)
    expect(port.commands()).toContainEqual({ name: 'skill:fresh', description: 'First version' })
    expect((await run(port, '/skill:fresh go')).reply).toContain('Body of fresh.')
    expect(await port.refreshSkills()).toBe(false)

    writeFileSync(join(agentDir, 'skills', 'fresh', 'SKILL.md'), skillMd('fresh', 'Second version'))
    expect(await port.refreshSkills()).toBe(true)
    expect(port.commands()).toContainEqual({ name: 'skill:fresh', description: 'Second version' })

    rmSync(join(agentDir, 'skills', 'fresh'), { recursive: true })
    expect(await port.refreshSkills()).toBe(true)
    expect(port.commands().map((c) => c.name)).not.toContain('skill:fresh')
  })

  it('leave a session that Pi is still answering alone', async () => {
    const host = await scripted()
    const port = await host.create({ cwd: work, mcpServers: [], gate: allow })
    ports.push(port)
    mkdirSync(join(agentDir, 'skills', 'fresh'), { recursive: true })
    writeFileSync(join(agentDir, 'skills', 'fresh', 'SKILL.md'), skillMd('fresh', 'First version'))

    const started = new Promise<void>((resolve) => {
      const stop = port.subscribe((event) => {
        if (event.type !== 'message_update') return
        stop()
        resolve()
      })
    })
    const answering = port.prompt('long', [])
    await started
    expect(await port.refreshSkills()).toBe(false)
    await port.abort()
    await answering
    expect(await port.refreshSkills()).toBe(true)
  })
})

describe('a real Pi session', () => {
  it('answers a prompt through the model, and keeps the conversation in Pi\'s session file so it can be reopened by its id', async () => {
    const host = await scripted()
    const port = await host.create({ cwd: work, mcpServers: [], gate: allow })
    const first = await run(port, 'say pong')
    await port.close()

    const reopened = await host.open(port.id, { cwd: work, mcpServers: [], gate: allow })
    if (reopened === undefined) throw new Error('the session was not found')
    ports.push(reopened)

    expect(first.reply).toBe('pong')
    expect(reopened.id).toBe(port.id)
    const roles = reopened.history().map((m: PiMessage) => m.role)
    expect(roles.filter((role) => role !== 'system')).toEqual(['user', 'assistant'])
    expect((await run(reopened, 'again')).reply).toBe('echo: again')
    expect(await host.open('no-such-session', { cwd: work, mcpServers: [], gate: allow })).toBeUndefined()
  })

  it('keeps its sessions where PI_CODING_AGENT_SESSION_DIR says, as the pi command does, and reopens them there', async () => {
    const dir = join(root, 'sessions-from-env')
    process.env['PI_CODING_AGENT_SESSION_DIR'] = dir
    const host = await scripted()
    const port = await host.create({ cwd: work, mcpServers: [], gate: allow })
    await run(port, 'hi')
    await port.close()

    const reopened = await host.open(port.id, { cwd: work, mcpServers: [], gate: allow })
    await reopened?.close()

    expect(readdirSync(dir).filter((name) => name.endsWith('.jsonl'))).toHaveLength(1)
    expect(existsSync(join(agentDir, 'sessions'))).toBe(false)
    expect(reopened?.id).toBe(port.id)
  })

  it('keeps its sessions in the sessionDir of settings.json when the variable is not set', async () => {
    const dir = join(root, 'sessions-from-settings')
    writeFileSync(join(agentDir, 'settings.json'), JSON.stringify({ sessionDir: dir }))
    const host = await scripted()
    const port = await host.create({ cwd: work, mcpServers: [], gate: allow })
    await run(port, 'hi')
    await port.close()

    expect(readdirSync(dir).filter((name) => name.endsWith('.jsonl'))).toHaveLength(1)
    expect((await host.open(port.id, { cwd: work, mcpServers: [], gate: allow }))?.id).toBe(port.id)
  })

  it('lists the sessions Pi keeps, for one folder or for every folder, with the name or the first message as the title', async () => {
    const host = await scripted()
    const other = join(root, 'other')
    mkdirSync(other)
    const request = { cwd: work, mcpServers: [], gate: allow }
    const first = await host.create(request)
    ports.push(first)
    await run(first, 'first question for Pi')
    const second = await host.create({ ...request, cwd: other })
    ports.push(second)
    await run(second, 'second question for Pi')
    const inWork = await host.list(work)
    expect(inWork).toHaveLength(1)
    expect(inWork[0]).toMatchObject({ id: first.id, cwd: work, title: 'first question for Pi' })
    const everywhere = await host.list(undefined)
    expect(everywhere.map((s) => s.id).sort()).toEqual([first.id, second.id].sort())
    expect(await host.list(join(root, 'nowhere'))).toEqual([])
  })

  it('titles a session with the name the user gave it in Pi, not with its first message', async () => {
    const host = await scripted()
    const port = await host.create({ cwd: work, mcpServers: [], gate: allow })
    ports.push(port)
    await run(port, 'a question that is not the name')
    const file = SessionManager.findById(work, port.id)
    if (file === undefined) throw new Error('no session file')
    const lastId = (JSON.parse(readFileSync(file, 'utf8').trim().split('\n').at(-1) ?? '{}') as { id: string }).id
    appendFileSync(file, `${JSON.stringify({ type: 'session_info', id: 'named-1', parentId: lastId, timestamp: new Date().toISOString(), name: 'Named by the user' })}\n`)
    expect((await host.list(work))[0]?.title).toBe('Named by the user')
  })

  it('does not find a session of another folder', async () => {
    const host = await scripted()
    const port = await host.create({ cwd: work, mcpServers: [], gate: allow })
    await run(port, 'hi')
    await port.close()

    expect(await host.open(port.id, { cwd: root, mcpServers: [], gate: allow })).toBeUndefined()
  })

  it('streams the thinking of a model that thinks, before its answer', async () => {
    const host = await scripted()
    const port = await host.create({ cwd: work, mcpServers: [], gate: allow })
    ports.push(port)

    const { events } = await run(port, 'think about rivers')

    const kinds = events.flatMap((e) => (e.type === 'message_update' ? [e.assistantMessageEvent.type] : []))
    expect(kinds.indexOf('thinking_delta')).toBeGreaterThanOrEqual(0)
    expect(kinds.indexOf('thinking_delta')).toBeLessThan(kinds.indexOf('text_delta'))
  })

  it('changes the model and the thinking level of the session', async () => {
    const host = await scripted()
    const port = await host.create({ cwd: work, mcpServers: [], gate: allow })
    ports.push(port)
    const plain = (await host.models()).find((m) => m.id === 'scripted-plain')
    if (plain === undefined) throw new Error('no plain model')

    port.setThinkingLevel('high')
    expect(port.thinkingLevel()).toBe('high')
    await port.setModel(plain)

    expect(port.model()?.id).toBe('scripted-plain')
    expect(port.thinkingLevels()).toEqual([])
  })

  it('reports the context usage after a turn', async () => {
    const host = await scripted()
    const port = await host.create({ cwd: work, mcpServers: [], gate: allow })
    ports.push(port)
    await run(port, 'hi')

    expect(port.usage()).toMatchObject({ size: 128000 })
    expect(port.usage()?.used).toBeGreaterThan(0)
  })

  it('stops a long answer when aborted', async () => {
    const host = await scripted()
    const port = await host.create({ cwd: work, mcpServers: [], gate: allow })
    ports.push(port)
    const events: PiEvent[] = []
    port.subscribe((event) => events.push(event))

    const running = port.prompt('long', [])
    await new Promise((resolve) => setTimeout(resolve, 300))
    await port.abort()
    await running

    expect(events.findLast((e) => e.type === 'agent_settled')).toMatchObject({ aborted: true })
  })
})

describe('the gate', () => {
  it('runs a write when the gate allows it, and blocks it with the gate\'s reason when it does not', async () => {
    const host = await scripted()
    const asked: string[] = []
    const gate: ToolGate = (call) => {
      asked.push(`${call.name}:${String(call.readOnlyHint)}:${String(call.nested)}`)
      return Promise.resolve(call.input !== null && typeof call.input === 'object' && 'path' in call.input && call.input.path === 'denied.txt' ? { allow: false, reason: 'The user said no.' } : { allow: true })
    }
    const port = await host.create({ cwd: work, mcpServers: [], gate })
    ports.push(port)

    const ok = await run(port, 'call-tool write {"path":"ok.txt","content":"fine"}')
    const blocked = await run(port, 'call-tool write {"path":"denied.txt","content":"no"}')

    expect(existsSync(join(work, 'ok.txt'))).toBe(true)
    expect(existsSync(join(work, 'denied.txt'))).toBe(false)
    expect(ok.reply).toContain('write: Successfully wrote')
    expect(blocked.reply).toContain('write failed: The user said no.')
    expect(asked).toEqual(['write:false:false', 'write:false:false'])
  })

  it('blocks a tool call when the gate itself throws, so a broken gate never lets one through', async () => {
    const host = await scripted()
    const port = await host.create({ cwd: work, mcpServers: [], gate: () => Promise.reject(new Error('gate broke')) })
    ports.push(port)

    await run(port, 'call-tool write {"path":"x.txt","content":"x"}')

    expect(existsSync(join(work, 'x.txt'))).toBe(false)
  })
})

describe('MCP servers of the client', () => {
  it('offers a server\'s tools to the model by name, calls them over HTTP with the client\'s headers, and shows the tool\'s read-only hint to the gate', async () => {
    const mcp = await serveMcp()
    const host = await scripted()
    const asked: string[] = []
    const gate: ToolGate = (call) => {
      asked.push(`${call.name}:${String(call.readOnlyHint)}`)
      return Promise.resolve({ allow: true })
    }
    const port = await host.create({ cwd: work, mcpServers: [{ name: 'tools', config: { url: mcp.url, headers: { 'X-Mishu-Session': 'abc' }, exposure: 'direct', timeout: 30 } }], gate })
    ports.push(port)

    const { reply } = await run(port, 'call-tool mcp__tools__shout {"text":"abc"}')

    expect(reply).toBe('tool results:\nmcp__tools__shout: ABC')
    expect(asked).toEqual(['mcp__tools__shout:true'])
    expect(mcp.headers.some((h) => h['x-mishu-session'] === 'abc')).toBe(true)
  })

  it('starts a stdio server of the client with its arguments and environment, and calls its tool', async () => {
    const host = await scripted()
    const script = fileURLToPath(new URL('./fixtures/stdio-mcp.mjs', import.meta.url))
    const port = await host.create({ cwd: work, mcpServers: [{ name: 'files', config: { command: process.execPath, args: [script], env: { LEVEL: 'debug' }, exposure: 'direct', timeout: 30 } }], gate: allow })
    ports.push(port)

    const { reply } = await run(port, 'call-tool mcp__files__whisper {"text":"LOUD"}')

    expect(reply).toBe('tool results:\nmcp__files__whisper: loud at debug')
  })
})
