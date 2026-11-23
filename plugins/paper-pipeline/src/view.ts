import type { SessionService } from '@mishu/acp-runtime'
import type { PaperPass, PaperRoleSession, PaperRoleSessionState, PaperRun, PaperStageId, PaperStep, SessionView } from '@mishu/protocol'
import { hasEnded, keyOf, parseKey, roleOfStep, taskOutcome } from './driver.ts'
import type { RunState } from './driver.ts'
import type { RunRecord } from './runs.ts'
import { ROLES, STAGE_ORDER, STAGES } from './stages.ts'
import type { NextStep } from './upstream.ts'

function roleState(session: SessionView, sessions: SessionService): PaperRoleSessionState {
  const events = sessions.events(session.id)
  const outcome = taskOutcome(events)
  if (outcome === 'failed' || outcome === 'cancelled') return 'cut'
  if (outcome !== undefined) return 'ended'
  if (hasEnded(session, events)) return 'cut'
  return session.status === 'needs-permission' ? 'needs-you' : 'working'
}

function stepOf(next: NextStep): PaperStep {
  switch (next.kind) {
    case 'role':
      return { step: next.step, ...(next.round === undefined ? {} : { round: next.round }), ...(next.tasks === undefined ? {} : { tasks: [...next.tasks] }) }
    case 'invalid':
      return { step: 'invalid', error: next.error }
    case 'ask-authors':
      return { step: 'ask_authors', round: next.round, tasks: [...next.tasks] }
    case 'done':
      return { step: 'done', reason: next.reason, scores: [...next.scores] }
  }
}

const scoresOf = (next: NextStep | undefined): readonly number[] => (next?.kind === 'done' || next?.kind === 'role' ? (next.scores ?? []) : [])

interface Placed {
  readonly pass: number
  readonly stage: PaperStageId
  readonly round: number
  readonly entry: PaperRoleSession
}

// The run view: the run session's keyed children placed by pass, stage and round, in Table 1 order.
export function runView(record: RunRecord, state: RunState, sessions: SessionService): PaperRun {
  const scores = scoresOf(state.next)
  const children = sessions
    .list()
    .filter((s) => s.parent === record.session)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const placed: Placed[] = []
  const chatSessions: SessionView['id'][] = []
  for (const child of children) {
    const text = keyOf(child)
    const key = text === undefined ? undefined : parseKey(text)
    const role = key === undefined ? undefined : roleOfStep(key.step)
    if (key === undefined || text === undefined || role === undefined) {
      chatSessions.push(child.id)
      continue
    }
    const { stage, side } = ROLES[role]
    placed.push({
      pass: key.pass,
      stage,
      round: key.round ?? 0,
      entry: { role, side, agent: child.agent, session: child.id, key: text, ...(key.task === undefined ? {} : { task: key.task }), state: roleState(child, sessions) },
    })
  }
  const passes: PaperPass[] = [...new Set(placed.map((p) => p.pass))]
    .sort((a, b) => a - b)
    .map((n) => {
      const inPass = placed.filter((p) => p.pass === n)
      const stages = STAGE_ORDER.filter((stage) => inPass.some((p) => p.stage === stage)).map((stage) => {
        const inStage = inPass.filter((p) => p.stage === stage)
        const rounds = [...new Set(inStage.map((p) => p.round))]
          .sort((a, b) => a - b)
          .map((k) => {
            const score = stage === 'review' ? scores[k] : undefined
            return { k, ...(score === undefined ? {} : { score }), sessions: inStage.filter((p) => p.round === k).map((p) => p.entry) }
          })
        return { stage, group: STAGES[stage].group, rounds }
      })
      return { n, ...(n === 1 ? { cause: 'start' as const } : {}), stages }
    })
  const status = record.stopped === true ? 'stopped' : state.finished ? 'finished' : state.gates.length > 0 ? 'waiting' : 'working'
  return {
    id: record.id,
    title: record.title,
    dir: record.dir,
    session: record.session,
    upstream: record.upstream,
    ...(record.venue === undefined ? {} : { venue: record.venue }),
    createdAt: record.createdAt,
    status,
    ...(state.next === undefined ? {} : { step: stepOf(state.next) }),
    passes,
    gates: [...state.gates],
    chatSessions,
  }
}
