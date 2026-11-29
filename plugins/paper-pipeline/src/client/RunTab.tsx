import { useMemo } from 'react'
import type { PaperStatusSession } from '@mishu/protocol'
import { useHost } from '@mishu/plugin-client'
import type { ViewProps } from '@mishu/plugin-client'
import { fetchRuns, fetchTrajectory, runHref, usePolling } from './api.ts'
import { agentName, capitalize, groupNumber, OUTCOME_WORDS, roleLabel, stageTitle } from './labels.ts'
import { parseKey, runOfSession, summaryOf } from './model.ts'
import styles from './tab.module.css'

const TAB_MS = 3000

function verdictOf(session: PaperStatusSession | undefined): string | undefined {
  if (session === undefined) return undefined
  if (session.state === 'invalid') return 'Invalid artifact'
  if (session.score !== undefined) return `Score ${String(session.score)}${session.outcome === undefined ? '' : `, ${OUTCOME_WORDS[session.outcome]}`}`
  if (session.verdict !== undefined) return capitalize(session.verdict)
  return session.outcome === undefined ? undefined : OUTCOME_WORDS[session.outcome]
}

export function RunTab({ sessionId }: ViewProps) {
  const { api, sessionHref } = useHost()
  const runs = usePolling(() => fetchRuns(api), () => TAB_MS, `tab:${sessionId ?? ''}`)
  const found = useMemo(() => (sessionId === undefined || runs.data === undefined ? undefined : runOfSession(runs.data, sessionId)), [runs.data, sessionId])
  const runId = found?.run.source === undefined ? found?.run.id : undefined
  const trajectory = usePolling(() => (runId === undefined ? Promise.resolve(undefined) : fetchTrajectory(api, runId)), () => TAB_MS, `trajectory:${runId ?? ''}`)

  if (runs.data === undefined) return <div className={styles['empty']}>{runs.error ?? 'Loading'}</div>
  if (found === undefined) return <div className={styles['empty']} data-testid="paper-tab-none">This session is not part of a paper run.</div>
  const { run, entry } = found
  const key = entry === undefined ? undefined : parseKey(entry.key)
  const status = trajectory.data?.trajectory.passes
    .flatMap((pass) => pass.stages.flatMap((stage) => stage.rounds.flatMap((round) => round.sessions.map((session) => ({ session, stage, round, pass })))))
    .find((candidate) => entry !== undefined && candidate.session.key === entry.key.split('~')[0])
  const verdict = verdictOf(status?.session)
  const rows: [string, string][] = []
  if (entry === undefined) {
    rows.push(['Session', run.session === sessionId ? 'The run session, the chat about this run' : 'A chat about this run'])
    rows.push(['State', summaryOf(run)])
  } else {
    if (status !== undefined) rows.push(['Stage', `${groupNumber(status.stage.group)} ${stageTitle(status.stage.stage)}`])
    else if (key !== undefined) rows.push(['Stage', stageTitle(key.stage)])
    if (key !== undefined) rows.push(['Pass', String(key.pass + 1)], ['Round', String(key.round)])
    rows.push(['Role', `${roleLabel(entry.role)}, ${entry.side}`], ['Agent', agentName(entry.agent)])
    if (entry.task !== undefined) rows.push(['Task', entry.task])
    rows.push(['State', entry.state === 'needs-you' ? 'Waiting for you' : entry.state === 'working' ? 'Running' : entry.state === 'cut' ? 'Cut before it finished' : 'Ended'])
    if (verdict !== undefined) rows.push(['Result', verdict])
  }
  return (
    <div className={styles['tab']} data-testid="paper-tab" data-run={run.id}>
      <p className={styles['run']}>
        <span>Paper run</span>
        <a href={runHref(run.id)}>{run.title}</a>
      </p>
      <dl className={styles['facts']}>
        {rows.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {status?.session.note !== undefined && <p className={styles['note']}>{status.session.note}</p>}
      {entry !== undefined && <a className={styles['back']} href={sessionHref(run.session)}>Open the run chat</a>}
    </div>
  )
}
