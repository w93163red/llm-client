import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { messageOf } from '@mishu/protocol'
import type { AgentSkillsResponse } from '@mishu/protocol'
import { z } from 'zod'
import { killGroup } from './adapter.ts'
import type { AgentRegistry } from './agents.ts'
import { findOnPath } from './installer.ts'
import { SessionError } from './session-error.ts'

const Reply = z.object({
  id: z.union([z.number(), z.string()]).optional(),
  result: z.unknown().optional(),
  error: z.object({ message: z.string() }).optional(),
})

// bunx downloads the adapter and its bundled Codex binary the first time it runs.
export function appServerTimeoutMs(cli: string | undefined, command: string): number {
  return !cli && command === 'bunx' ? 120_000 : 10_000
}

export async function readCodexAppServer(agents: AgentRegistry, method: 'skills/list' | 'thread/read', params: Record<string, unknown>): Promise<unknown> {
  const entry = agents.get('codex')
  if (!entry || entry.env?.['MISHU_FAKE_PROFILE'] === 'codex') throw new SessionError('agent-unavailable', 'Codex is unavailable')
  const env = agents.childEnv(entry)
  const cli = env['CODEX_PATH'] || findOnPath('codex', env)
  // Packaged and bunx installs can both use the CLI bundled with the ACP adapter.
  const args = cli ? [] : [...entry.args, 'cli']
  const child = spawn(cli ?? entry.command, [...args, 'app-server'], { env, detached: true, stdio: ['pipe', 'pipe', 'ignore'] })
  const closed = new Promise<void>((resolve) => child.once('close', () => { resolve() }))
  const lines = createInterface({ input: child.stdout })
  let timer: NodeJS.Timeout | undefined
  try {
    return await new Promise<unknown>((resolve, reject) => {
      timer = setTimeout(() => { reject(new Error(`Codex timed out reading ${method}`)) }, appServerTimeoutMs(cli, entry.command))
      child.once('error', reject)
      child.once('close', () => { reject(new Error(`Codex closed before answering ${method}`)) })
      child.stdin.on('error', reject)
      const write = (request: object): void => { child.stdin.write(JSON.stringify(request) + '\n') }
      lines.on('line', (line) => {
        try {
          const reply = Reply.parse(JSON.parse(line))
          if (reply.error) throw new Error(reply.error.message)
          if (reply.id === 1) {
            write({ method: 'initialized' })
            write({ id: 2, method, params })
          } else if (reply.id === 2) {
            resolve(reply.result)
          }
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)))
        }
      })
      write({ id: 1, method: 'initialize', params: { clientInfo: { name: 'mishu', version: '0.1' } } })
    })
  } catch (error) {
    throw new SessionError('agent-unavailable', messageOf(error))
  } finally {
    clearTimeout(timer)
    lines.close()
    child.stdin.end()
    const stop = setTimeout(() => { killGroup(child, 'SIGKILL') }, 500)
    await closed
    clearTimeout(stop)
  }
}

const Skill = z.object({ name: z.string().min(1), description: z.string(), shortDescription: z.string().nullish(), enabled: z.boolean() })
const SkillsResult = z.object({ data: z.array(z.object({ skills: z.array(Skill) })) })

export async function codexSkills(agents: AgentRegistry, cwd: string): Promise<AgentSkillsResponse> {
  if (agents.get('codex')?.env?.['MISHU_FAKE_PROFILE'] === 'codex') return { skills: [] }
  const result = SkillsResult.parse(await readCodexAppServer(agents, 'skills/list', { cwds: [cwd] }))
  const skills = new Map<string, AgentSkillsResponse['skills'][number]>()
  for (const entry of result.data) {
    for (const skill of entry.skills) {
      if (skill.enabled && !skills.has(skill.name)) skills.set(skill.name, { name: skill.name, description: skill.shortDescription ?? skill.description })
    }
  }
  return { skills: [...skills.values()] }
}
