import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PluginHost } from '@mishu/plugin-host'
import type { TranscriptEvent } from '@mishu/protocol'
import { acpRuntime, AgentsService, SessionsService } from '../src/index.ts'

export async function tempDir(prefix: string): Promise<string> {
  return mkdtemp(join(tmpdir(), prefix))
}

export async function removeDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true })
}

export async function waitFor(check: () => boolean, what: string, timeoutMs = 5000): Promise<void> {
  const started = Date.now()
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

export const kinds = (events: readonly TranscriptEvent[]): string[] => events.map((e) => e.kind)

export async function boot(dataDir: string, env: NodeJS.ProcessEnv = {}) {
  const host = new PluginHost({
    builtins: { 'acp-runtime': acpRuntime({ dataDir, env: { ...process.env, MISHU_DEV_FAKE_AGENT: '1', ...env } }) },
  })
  await host.boot()
  const sessions = host.service(SessionsService)
  const agents = host.service(AgentsService)
  if (!sessions || !agents) throw new Error(`acp-runtime did not start: ${JSON.stringify(host.statuses())}`)
  return { host, sessions, agents }
}
