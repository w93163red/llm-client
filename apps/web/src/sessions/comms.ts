import type { CommsMessage, DelegationKind, SessionView, TeamNode } from '@mishu/protocol'
import type { Block, ToolBlock } from '../conversation/reducer.ts'
import { formatElapsed, secondsBetween } from '../lib/format.ts'

const TOOL_NAME = /(?:^|[^a-z0-9])(handoff|assign)(?:\s*\(mcp\))?$/i

function hasTaskArguments(input: unknown): input is { agent: string; prompt: string } {
  if (typeof input !== 'object' || input === null) return false
  const fields = input as Record<string, unknown>
  return typeof fields['agent'] === 'string' && typeof fields['prompt'] === 'string'
}

export function delegationOf(tool: Pick<ToolBlock, 'title' | 'rawInput'>): { via: DelegationKind; prompt: string } | null {
  const named = TOOL_NAME.exec(tool.title.trim())?.[1]?.toLowerCase()
  if ((named !== 'handoff' && named !== 'assign') || !hasTaskArguments(tool.rawInput)) return null
  return { via: named, prompt: tool.rawInput.prompt }
}

export function teamOf(teams: readonly TeamNode[], sessionId: string): TeamNode | null {
  const holds = (node: TeamNode): boolean => node.id === sessionId || node.children.some(holds)
  return teams.find(holds) ?? null
}

export function membersOf(team: TeamNode): TeamNode[] {
  return [team, ...team.children.flatMap(membersOf)]
}

export function tasksOf(team: TeamNode): TeamNode[] {
  return membersOf(team).slice(1)
}

export function delegatedBy(teams: readonly TeamNode[], sessionId: string): TeamNode[] {
  const team = teamOf(teams, sessionId)
  return (team === null ? undefined : findNode(team, sessionId))?.children.slice() ?? []
}

export function findNode(team: TeamNode, id: string): TeamNode | undefined {
  return membersOf(team).find((node) => node.id === id)
}

export function callerOf(team: TeamNode, id: string): TeamNode | undefined {
  return membersOf(team).find((node) => node.children.some((child) => child.id === id))
}

export function childLinks(blocks: readonly Block[], parentId: string, teams: readonly TeamNode[]): ReadonlyMap<string, string> {
  const team = teamOf(teams, parentId)
  const parent = team === null ? undefined : findNode(team, parentId)
  const unclaimed = [...(parent?.children ?? [])]
  const links = new Map<string, string>()
  for (const block of blocks) {
    if (block.type !== 'tool') continue
    const call = delegationOf(block)
    if (call === null) continue
    const index = unclaimed.findIndex((child) => child.via === call.via && child.prompt === call.prompt)
    const child = unclaimed[index]
    if (child === undefined) continue
    unclaimed.splice(index, 1)
    links.set(block.toolCallId, child.id)
  }
  return links
}

export type TaskState = 'running' | 'needs-you' | 'done' | 'failed'

export function taskState(status: TeamNode['status']): TaskState {
  if (status === 'running') return 'running'
  if (status === 'needs-permission') return 'needs-you'
  return status === 'failed' ? 'failed' : 'done'
}

export function taskElapsedSeconds(node: TeamNode, nowMs: number): number | null {
  if (node.status === 'running' || node.status === 'needs-permission') return secondsBetween(node.createdAt, nowMs)
  if (node.endedAt === undefined) return null
  return Math.max(0, Math.floor((Date.parse(node.endedAt) - Date.parse(node.createdAt)) / 1000))
}

export const isLiveTask = (node: TeamNode): boolean => node.status === 'running' || node.status === 'needs-permission'

export function taskElapsedText(node: TeamNode, nowMs: number): string | null {
  const seconds = taskElapsedSeconds(node, nowMs)
  return seconds === null ? null : formatElapsed(seconds)
}

export function taskSummary(tasks: readonly TeamNode[]): string {
  const count = (state: TaskState) => tasks.filter((task) => taskState(task.status) === state).length
  const parts = [
    [count('running'), 'running'],
    [count('needs-you'), 'waiting for approval'],
    [count('failed'), 'failed'],
    [count('done'), 'done'],
  ] as const
  const shown = parts.filter(([n]) => n > 0).map(([n, label]) => `${String(n)} ${label}`)
  return shown.length === 0 ? 'No delegated work yet' : shown.join(', ')
}

export function waitingCount(messages: readonly CommsMessage[]): number {
  return messages.filter((m) => m.state === 'queued' || m.state === 'blocked' || m.state === 'held').length
}

export function parentOf(session: SessionView, all: readonly SessionView[]): SessionView | null {
  return session.parent === undefined ? null : (all.find((candidate) => candidate.id === session.parent) ?? null)
}

export const MAX_DELEGATION_DEPTH = 2

export function delegationDepth(session: SessionView, all: readonly SessionView[]): number {
  let depth = 0
  for (let at = parentOf(session, all); at !== null; at = parentOf(at, all)) depth += 1
  return depth
}

export function relativesOf(session: SessionView, all: readonly SessionView[]): SessionView[] {
  return all.filter((other) => other.id !== session.id && (other.id === session.parent || other.parent === session.id))
}
