import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { acpRuntime, AgentsService, McpServersService, SessionsService } from '@mishu/acp-runtime'
import type { SessionService } from '@mishu/acp-runtime'
import { PluginHost } from '@mishu/plugin-host'
import type { SessionView } from '@mishu/protocol'
import { agentComms, AgentCommsService } from '../src/index.ts'
import type { AgentCommsOptions } from '../src/index.ts'

export async function tempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'mishu-comms-'))
}

export async function removeDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true })
}

export async function boot(dataDir: string, options: Omit<AgentCommsOptions, 'dataDir'> = {}, env: NodeJS.ProcessEnv = {}) {
  const host = new PluginHost({
    builtins: {
      'acp-runtime': acpRuntime({ dataDir, env: { ...process.env, MISHU_DEV_FAKE_AGENT: '1', ...env } }),
      'agent-comms': agentComms({ dataDir, ...options }),
    },
  })
  await host.boot()
  const sessions = host.service(SessionsService)
  const agents = host.service(AgentsService)
  const comms = host.service(AgentCommsService)
  const mcp = host.service(McpServersService)
  if (!sessions || !agents || !comms || !mcp) throw new Error(`plugins did not start: ${JSON.stringify(host.statuses())}`)
  return { host, sessions, agents, comms, mcp }
}

export type Runtime = Awaited<ReturnType<typeof boot>>

export async function waitFor(check: () => boolean, what: string, timeoutMs = 8000): Promise<void> {
  const started = Date.now()
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

export function newRoot(runtime: Runtime): Promise<SessionView> {
  return runtime.sessions.create({ agent: 'fake', cwd: '/work', title: 'root' })
}

export async function say(sessions: SessionService, id: string, text: string): Promise<string> {
  const turn = await sessions.prompt(id, text)
  const result = await turn.done
  if (result.kind !== 'stopped') throw new Error(`turn failed: ${result.message}`)
  return lastAssistant(sessions, id)
}

export function lastAssistant(sessions: SessionService, id: string): string {
  const text = sessions.events(id).findLast((event) => event.kind === 'assistant')
  return text?.kind === 'assistant' ? text.text : ''
}

export function userTexts(sessions: SessionService, id: string): string[] {
  return sessions.events(id).flatMap((event) => (event.kind === 'user' ? [event.text] : []))
}

export function childrenOf(sessions: SessionService, parent: string): SessionView[] {
  return sessions.list().filter((s) => s.parent === parent).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

export function directive(tool: string, args: Record<string, unknown>): string {
  return `call ${tool} ${JSON.stringify(args)}`
}
