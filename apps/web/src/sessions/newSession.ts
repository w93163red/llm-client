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
  if (agent.installed) return command
  if (agent.install?.state === 'installing') return agent.install.progress
  if (agent.install?.state === 'failed') return `Install failed. ${agent.install.error}`
  if (agent.install?.state === 'missing') return 'Click to install it. Mishu downloads the adapter once.'
  return `${command} is not installed on this machine`
}

export function installTag(agent: AgentInfo): string {
  if (agent.install?.state === 'installing') return 'Installing'
  if (agent.install?.state === 'failed') return 'Install failed'
  return 'Not installed'
}

export function canInstall(agent: AgentInfo): boolean {
  return !agent.installed && (agent.install?.state === 'missing' || agent.install?.state === 'failed')
}

export function isInstalling(agents: readonly AgentInfo[] | null): boolean {
  return agents?.some((agent) => agent.install?.state === 'installing') ?? false
}

export function cwdProblem(cwd: string): string | null {
  const trimmed = cwd.trim()
  if (trimmed === '') return 'Enter the folder the agent should work in.'
  if (!trimmed.startsWith('/')) return 'The folder must be an absolute path, starting with /.'
  return null
}

export const RECENT_FOLDER_LIMIT = 5

export function recentFolders(sessions: readonly SessionView[], limit = RECENT_FOLDER_LIMIT): string[] {
  const newest = new Map<string, string>()
  for (const session of sessions) {
    const seen = newest.get(session.cwd)
    if (seen === undefined || session.updatedAt > seen) newest.set(session.cwd, session.updatedAt)
  }
  return [...newest.entries()].sort((a, b) => b[1].localeCompare(a[1]) || a[0].localeCompare(b[0])).slice(0, limit).map(([cwd]) => cwd)
}
