import type { AgentId, AgentInfo, SessionView } from '@mishu/protocol'

export interface NewSessionDefaults {
  readonly agent: AgentId | null
  readonly cwd: string
}

export function newSessionDefaults(sessions: readonly SessionView[], agents: readonly AgentInfo[]): NewSessionDefaults {
  const latest = sessions.reduce<SessionView | null>((best, s) => (best === null || s.updatedAt > best.updatedAt ? s : best), null)
  const usable = (id: AgentId | undefined) => agents.find((agent) => agent.id === id && agent.installed)?.id
  return {
    agent: usable(latest?.agent) ?? usable('fake') ?? agents.find((agent) => agent.installed)?.id ?? null,
    cwd: latest?.cwd ?? '',
  }
}

export function agentDetail(agent: AgentInfo): string {
  const command = agent.command.split('/').at(-1) ?? agent.command
  return agent.installed ? command : `${command} is not installed on this machine`
}

export function cwdProblem(cwd: string): string | null {
  const trimmed = cwd.trim()
  if (trimmed === '') return 'Enter the folder the agent should work in.'
  if (!trimmed.startsWith('/')) return 'The folder must be an absolute path, starting with /.'
  return null
}
