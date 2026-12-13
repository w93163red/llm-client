import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { PaperGate, PaperGateAnswer } from '@mishu/protocol'
import { PAPER_DECISION_PART } from '@mishu/protocol'
import { useHost } from '@mishu/plugin-client'
import { answerGate, fetchTaskGoals, fileHref, messageOf, stopRun } from './api.ts'
import { CARD, ERROR, FIELD, LINK, TEXTAREA } from './look.ts'

interface Props {
  readonly runId: string
  readonly dir: string
  readonly gate: PaperGate
  readonly onAnswered: () => void
}

const LABEL = 'text-[13px]/5 font-medium text-foreground'
const ACTIONS = 'flex flex-wrap gap-2 border-t pt-3'
const NO_NEW_DATA = 'The authors have no new data for this task.'

function relative(dir: string, path: string): string {
  return path.startsWith(`${dir}/`) ? path.slice(dir.length + 1) : path
}

function Frame({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  const frame = useRef<HTMLElement>(null)
  useEffect(() => {
    if (window.location.hash.endsWith(`/${PAPER_DECISION_PART}`)) frame.current?.scrollIntoView({ block: 'center' })
  }, [])
  return (
    <section ref={frame} className={`${CARD} my-1 mb-2.5 flex max-w-[640px] flex-col gap-2 px-4 py-3 text-[13px]/5 [&_p]:m-0 [&_p:not([role=alert])]:text-muted-foreground`} aria-label="Decision" data-testid="paper-decision">
      <h3 className="m-0 text-sm/[22px] font-medium text-foreground">{title}</h3>
      {children}
    </section>
  )
}

export function Decision({ runId, dir, gate, onAnswered }: Props) {
  const { api, ui, sessionHref } = useHost()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [reason, setReason] = useState('')
  const [by, setBy] = useState('1')
  const [responses, setResponses] = useState<Readonly<Record<string, string>>>({})
  const [goals, setGoals] = useState<Readonly<Record<string, string>>>({})
  const plan = gate.kind === 'new-data' ? relative(dir, gate.plan) : undefined
  useEffect(() => {
    if (plan === undefined) return undefined
    let stale = false
    fetchTaskGoals(api, runId, plan).then(
      (found) => { if (!stale) setGoals(found) },
      () => undefined,
    )
    return () => { stale = true }
  }, [api, runId, plan])

  const send = async (answer: PaperGateAnswer): Promise<void> => {
    setBusy(true)
    setError(undefined)
    try {
      await answerGate(api, runId, gate.id, answer)
      onAnswered()
    } catch (failure) {
      setError(messageOf(failure))
    } finally {
      setBusy(false)
    }
  }
  const stop = async (): Promise<void> => {
    setBusy(true)
    setError(undefined)
    try {
      await stopRun(api, runId)
      onAnswered()
    } catch (failure) {
      setError(messageOf(failure))
    } finally {
      setBusy(false)
    }
  }
  const failure = error === undefined ? null : <p className={ERROR} role="alert">{error}</p>
  const reasonField = (
    <label className={FIELD}>
      <span className={LABEL}>Reason, logged with the decision</span>
      <ui.Input className="w-full" value={reason} onChange={(event) => { setReason(event.target.value) }} placeholder="Why" />
    </label>
  )

  switch (gate.kind) {
    case 'new-data': {
      const filled = gate.taskIds.every((task) => (responses[task] ?? '').trim() !== '')
      return (
        <Frame title="New data needed">
          <p>The rebuttal plan asks the authors for data on each task below. Answer each one, or say there is none.</p>
          <p><a className={LINK} href={fileHref(runId, relative(dir, gate.plan))} target="_blank" rel="noreferrer">Read the plan</a></p>
          {gate.taskIds.map((task) => (
            <label key={task} className={FIELD}>
              <span className={LABEL}>{goals[task] === undefined || goals[task] === '' ? `Answer for task ${task}` : `Answer for ${goals[task]} (task ${task})`}</span>
              <textarea className={TEXTAREA} rows={3} value={responses[task] ?? ''} onChange={(event) => { setResponses({ ...responses, [task]: event.target.value }) }} />
            </label>
          ))}
          {failure}
          <div className={ACTIONS}>
            <ui.Button tone="primary" disabled={busy || !filled} onClick={() => { void send({ kind: 'new-data', responses: Object.fromEntries(gate.taskIds.map((task) => [task, (responses[task] ?? '').trim()])) }) }}>Send answers</ui.Button>
            <ui.Button disabled={busy} onClick={() => { void send({ kind: 'new-data', responses: Object.fromEntries(gate.taskIds.map((task) => [task, NO_NEW_DATA])) }) }}>No new data</ui.Button>
          </div>
        </Frame>
      )
    }
    case 'input-changed':
      return (
        <Frame title="The input changed">
          <p>These files under the target changed after the run pinned them. Rerun what read them, then accept the new state.</p>
          <ul className="m-0 list-disc pl-[18px] text-xs/[18px] text-muted-foreground [overflow-wrap:anywhere]">{gate.files.map((file) => <li key={file}>{relative(dir, file)}</li>)}</ul>
          {reasonField}
          {failure}
          <div className={ACTIONS}>
            <ui.Button tone="primary" disabled={busy || reason.trim() === ''} onClick={() => { void send({ kind: 'input-changed', reason: reason.trim() }) }}>Accept the new input</ui.Button>
          </div>
        </Frame>
      )
    case 'budget': {
      const amount = Number(by)
      const valid = Number.isInteger(amount) && amount >= 1 && amount <= 20 && reason.trim() !== ''
      return (
        <Frame title="Budget spent">
          <p>{`The ${gate.reason.replace(/_/g, ' ')} budget ran out. Give it more rounds to go on, or stop here.`}</p>
          <label className={FIELD}>
            <span className={LABEL}>Rounds to add</span>
            <ui.Input className="w-full" type="number" min={1} max={20} value={by} onChange={(event) => { setBy(event.target.value) }} />
          </label>
          {reasonField}
          {failure}
          <div className={ACTIONS}>
            <ui.Button tone="primary" disabled={busy || !valid} onClick={() => { void send({ kind: 'budget', by: amount, reason: reason.trim() }) }}>Extend the budget</ui.Button>
            <ui.Button disabled={busy} onClick={() => { void stop() }}>Stop the run</ui.Button>
          </div>
        </Frame>
      )
    }
    case 'stalled':
      return (
        <Frame title="A step is stuck">
          <p>{`Two sessions for ${gate.step} ended without writing their file. Look at them, then try the step again.`}</p>
          <p className="flex flex-wrap gap-x-4 gap-y-1">
            {gate.sessions.map((id, position) => <a key={id} className={LINK} href={sessionHref(id)}>{`Open attempt ${String(position + 1)}`}</a>)}
          </p>
          {failure}
          <div className={ACTIONS}>
            <ui.Button tone="primary" disabled={busy} onClick={() => { void send({ kind: 'stalled' }) }}>Try the step again</ui.Button>
          </div>
        </Frame>
      )
    case 'problem':
      return (
        <Frame title="The run hit a problem">
          <p className="[overflow-wrap:anywhere]">{gate.message}</p>
          {failure}
          <div className={ACTIONS}>
            <ui.Button tone="primary" disabled={busy} onClick={() => { void send({ kind: 'problem' }) }}>Try again</ui.Button>
            <ui.Button disabled={busy} onClick={() => { void stop() }}>Stop the run</ui.Button>
          </div>
        </Frame>
      )
  }
}
