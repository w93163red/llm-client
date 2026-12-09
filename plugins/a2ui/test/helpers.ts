import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { acpRuntime, SessionsService } from '@mishu/acp-runtime'
import type { SessionService } from '@mishu/acp-runtime'
import { PluginHost } from '@mishu/plugin-host'
import type { SessionView, TranscriptEvent, UiMessage } from '@mishu/protocol'
import { a2ui, UiService } from '../src/index.ts'

export async function tempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'mishu-a2ui-'))
}

export async function removeDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true })
}

export async function boot(dataDir: string, env: NodeJS.ProcessEnv = {}) {
  const host = new PluginHost({
    builtins: {
      'acp-runtime': acpRuntime({ dataDir, env: { ...process.env, MISHU_DEV_FAKE_AGENT: '1', MISHU_FAKE_NO_STEERING: '1', ...env } }),
      a2ui: a2ui(),
    },
  })
  await host.boot()
  const sessions = host.service(SessionsService)
  const ui = host.service(UiService)
  if (!sessions || !ui) throw new Error(`plugins did not start: ${JSON.stringify(host.statuses())}`)
  return { host, sessions, ui }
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

export async function say(sessions: SessionService, id: string, text: string): Promise<void> {
  const turn = await sessions.prompt(id, text)
  const result = await turn.done
  if (result.kind !== 'stopped') throw new Error(`turn failed: ${result.message}`)
}

export function directive(tool: string, args: Record<string, unknown>): string {
  return `call ${tool} ${JSON.stringify(args)}`
}

export function uiEvents(sessions: SessionService, id: string): Extract<TranscriptEvent, { kind: 'ui' }>[] {
  return sessions.events(id).filter((event): event is Extract<TranscriptEvent, { kind: 'ui' }> => event.kind === 'ui')
}

export function userEvents(sessions: SessionService, id: string): Extract<TranscriptEvent, { kind: 'user' }>[] {
  return sessions.events(id).filter((event): event is Extract<TranscriptEvent, { kind: 'user' }> => event.kind === 'user')
}

export function lastAssistantText(sessions: SessionService, id: string): string {
  const event = sessions.events(id).findLast((candidate) => candidate.kind === 'assistant')
  return event?.kind === 'assistant' ? event.text : ''
}

export const CATALOG = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json'

export function create(surfaceId: string, extra: Record<string, unknown> = {}): UiMessage {
  return { version: '1.0', createSurface: { surfaceId, catalogId: CATALOG, ...extra } }
}

export function components(surfaceId: string, list: readonly Record<string, unknown>[]): UiMessage {
  return { version: '1.0', updateComponents: { surfaceId, components: list } }
}

export const FORM: readonly Record<string, unknown>[] = [
  { id: 'root', component: 'Card', child: 'col' },
  { id: 'col', component: 'Column', children: ['pick', 'status', 'send'] },
  { id: 'pick', component: 'ChoicePicker', label: 'Option', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }], value: { '@path': '/choice' } },
  { id: 'status', component: 'Text', text: { '@path': '/status' } },
  { id: 'sendLabel', component: 'Text', text: 'Send' },
  { id: 'send', component: 'Button', child: 'sendLabel', action: { event: { name: 'pick', context: { choice: { '@path': '/choice' } } } } },
]
