import { readFileSync } from 'node:fs'
import { isAbsolute, join, relative, sep } from 'node:path'
import type { SessionService } from '@mishu/acp-runtime'
import type { PaperPass, PaperRoleSession, PaperRoleSessionState, PaperRun, PaperStageId, PaperStep, SessionView, TranscriptEvent } from '@mishu/protocol'
import { hasEnded, headOf, isParked, parseKey, taskOutcome } from './driver.ts'
import type { RunState } from './driver.ts'
import type { RunRecord } from './runs.ts'
import type { StageSection } from './stages.ts'
import type { NextStep } from './upstream.ts'

function roleState(session: SessionView, events: readonly TranscriptEvent[]): PaperRoleSessionState {
  const outcome = taskOutcome(events)
  if (isParked(session, events, Date.now())) return session.status === 'needs-permission' ? 'needs-you' : 'working'
  if (outcome === 'failed' || outcome === 'cancelled') return 'cut'
  if (outcome !== undefined) return 'ended'
  if (hasEnded(session, events)) return 'cut'
  return session.status === 'needs-permission' ? 'needs-you' : 'working'
}

const WRITE_KINDS: ReadonlySet<string> = new Set(['edit', 'delete', 'move'])
const MAX_FILES = 24

function inputPath(input: unknown): string | undefined {
  if (typeof input !== 'object' || input === null) return undefined
  for (const field of ['file_path', 'filePath', 'path']) {
    const value = (input as Record<string, unknown>)[field]
    if (typeof value === 'string' && value !== '') return value
  }
  return undefined
}

function inRunDir(dir: string, path: string): string | undefined {
  if (!isAbsolute(path)) return path.startsWith('..') ? undefined : path
  const rel = relative(dir, path)
  return rel === '' || rel.startsWith(`..${sep}`) || rel === '..' || isAbsolute(rel) ? undefined : rel
}

export function writtenFiles(dir: string, events: readonly TranscriptEvent[]): string[] {
  const found = new Set<string>()
  const add = (path: string | undefined): void => {
    const rel = path === undefined ? undefined : inRunDir(dir, path)
    if (rel !== undefined) found.add(rel)
  }
  for (const event of events) {
    if (event.kind === 'tool.start' && WRITE_KINDS.has(event.toolKind)) add(inputPath(event.rawInput))
    else if (event.kind === 'tool.update') for (const part of event.content) if (part.type === 'diff') add(part.path)
  }
  return [...found].slice(0, MAX_FILES)
}

function endedAtOf(session: SessionView, events: readonly TranscriptEvent[]): string | undefined {
  if (session.delegation?.endedAt !== undefined) return session.delegation.endedAt
  const task = events.find((event) => event.kind === 'user')
  if (task === undefined) return undefined
  return events.find((event) => event.seq > task.seq && event.kind === 'status' && event.status.state === 'idle')?.ts
}

function stepOf(next: NextStep): PaperStep {
  switch (next.step) {
    case 'run':
      return { step: 'run', sessions: next.sessions.map((session) => session.key) }
    case 'ask_authors':
      return { step: 'ask_authors', round: next.round, tasks: [...next.tasks] }
    case 'invalid':
      return { step: 'invalid', kind: next.kind, error: next.error }
    case 'done':
      return { step: 'done', reason: next.reason, ...(next.budget === undefined ? {} : { budget: next.budget }), ...(next.export === undefined ? {} : { export: next.export }) }
  }
}

function reviewScore(dir: string, pass: number, round: number): number | undefined {
  try {
    const review: unknown = JSON.parse(readFileSync(join(dir, `pass-${String(pass)}`, '07-paper', 'rounds', String(round), 'review.json'), 'utf8'))
    const score = typeof review === 'object' && review !== null && 'score' in review ? review.score : undefined
    return typeof score === 'number' ? score : undefined
  } catch {
    return undefined
  }
}

interface Placed {
  readonly pass: number
  readonly stage: PaperStageId
  readonly round: number
  readonly entry: PaperRoleSession
}

export function runView(record: RunRecord, state: RunState, sessions: SessionService, stages: readonly StageSection[]): PaperRun {
  const children = sessions
    .list()
    .filter((s) => s.parent === record.session)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const placed: Placed[] = []
  const chatSessions: SessionView['id'][] = []
  for (const child of children) {
    const head = headOf(child)
    const key = head === undefined ? undefined : parseKey(head.key)
    if (key === undefined || head === undefined) {
      chatSessions.push(child.id)
      continue
    }
    const { role, task } = key
    const events = sessions.events(child.id)
    const endedAt = endedAtOf(child, events)
    placed.push({
      pass: key.pass,
      stage: key.stage,
      round: key.round,
      entry: {
        role,
        side: head.side,
        agent: child.agent,
        session: child.id,
        key: head.key,
        ...(task === undefined ? {} : { task }),
        state: roleState(child, events),
        startedAt: events.find((event) => event.kind === 'user')?.ts ?? child.createdAt,
        ...(endedAt === undefined ? {} : { endedAt }),
        files: writtenFiles(record.dir, events),
      },
    })
  }
  const passes: PaperPass[] = [...new Set(placed.map((p) => p.pass))]
    .sort((a, b) => a - b)
    .map((n) => {
      const inPass = placed.filter((p) => p.pass === n)
      const order = [...new Set([...stages.map((s) => s.id), ...inPass.map((p) => p.stage)])]
      const run = order.filter((stage) => inPass.some((p) => p.stage === stage)).map((stage) => {
        const inStage = inPass.filter((p) => p.stage === stage)
        const rounds = [...new Set(inStage.map((p) => p.round))]
          .sort((a, b) => a - b)
          .map((k) => {
            const score = stage === 'review' ? reviewScore(record.dir, n, k) : undefined
            return { k, ...(score === undefined ? {} : { score }), sessions: inStage.filter((p) => p.round === k).map((p) => p.entry) }
          })
        const group = stages.find((s) => s.id === stage)?.section
        return { stage, ...(group === undefined ? {} : { group }), rounds }
      })
      const cause = state.next?.passes[n]
      return { n, ...(cause === undefined ? {} : { cause }), stages: run }
    })
  const status = record.stopped === true ? 'stopped' : record.source !== undefined ? 'planning' : state.finished ? 'finished' : state.gates.length > 0 ? 'waiting' : 'working'
  return {
    id: record.id,
    title: record.title,
    dir: record.dir,
    session: record.session,
    upstream: record.upstream,
    ...(record.venue === undefined ? {} : { venue: record.venue }),
    createdAt: record.createdAt,
    ...(record.source === undefined ? {} : { source: record.source }),
    status,
    ...(state.next === undefined ? {} : { step: stepOf(state.next) }),
    ...(state.next?.best === undefined ? {} : { best: state.next.best }),
    passes,
    gates: [...state.gates],
    chatSessions,
  }
}
