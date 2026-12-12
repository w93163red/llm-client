import { useLayoutEffect, useMemo, useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import type { PaperRun } from '@mishu/protocol'
import { useHost } from '@mishu/plugin-client'
import { fetchTrajectory, fileHref, messageOf, stopRun, usePolling } from './api.ts'
import { Decision } from './Decision.tsx'
import { buildModel } from './model.ts'
import type { Row, RunModel } from './model.ts'
import { Process } from './Process.tsx'
import { cx } from './cx.ts'
import styles from './screen.module.css'

const LIVE_MS = 2000
const IDLE_MS = 15000

function StopButton({ id, onStopped }: { readonly id: string; readonly onStopped: () => void }) {
  const { api, ui } = useHost()
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string>()
  if (!asking) return <ui.Button data-testid="paper-stop" onClick={() => { setAsking(true) }}>Stop run</ui.Button>
  const stop = async (): Promise<void> => {
    try {
      await stopRun(api, id)
      setAsking(false)
      onStopped()
    } catch (failure) {
      setError(messageOf(failure))
    }
  }
  return (
    <span className={styles['confirm']}>
      <span>Stop this run and its sessions?</span>
      <ui.Button tone="danger" data-testid="paper-stop-confirm" onClick={() => { void stop() }}>Stop</ui.Button>
      <ui.Button onClick={() => { setAsking(false) }}>Keep running</ui.Button>
      {error !== undefined && <span className={styles['error']} role="alert">{error}</span>}
    </span>
  )
}

function withChildren(rows: readonly Row[]): Row[] {
  return rows.flatMap((row) => (row.children.length > 0 ? [row, ...withChildren(row.children)] : []))
}

function useWidth(): { readonly width: number | undefined; readonly ref: (el: HTMLElement | null) => void } {
  const [el, setEl] = useState<HTMLElement | null>(null)
  const [width, setWidth] = useState<number>()
  useLayoutEffect(() => {
    if (el === null) return undefined
    const measure = (): void => { setWidth(Math.round(el.getBoundingClientRect().width)) }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    observer?.observe(el)
    return () => { observer?.disconnect() }
  }, [el])
  return { width, ref: setEl }
}

function goToDecision(): void {
  document.querySelector('[data-testid="paper-decision"]')?.scrollIntoView({ block: 'center' })
}

function Status({ model }: { readonly model: RunModel }) {
  const { sessionHref } = useHost()
  const { status } = model
  return (
    <p className={cx(styles['status'], styles[`t-${status.tone}`])} data-testid="paper-status" data-tone={status.tone}>
      {status.tone === 'running' && <LoaderCircle className={styles['spin']} aria-hidden />}
      <span>
        <b>{status.bold}</b>
        {status.text === '' ? '' : ` ${status.text}`}
      </span>
      {status.session !== undefined && <a href={sessionHref(status.session)}>Open its session</a>}
      {status.tone === 'waiting' && status.session === undefined && <button type="button" className={styles['go']} onClick={goToDecision}>Go to the decision</button>}
    </p>
  )
}

function Checks({ model }: { readonly model: RunModel }) {
  return (
    <section>
      <h2 className={styles['sec']}>Checks</h2>
      <table className={styles['checks']} data-testid="paper-checks">
        <tbody>
          {model.checks.map((check) => (
            <tr key={check.id}>
              <td>{check.id === 'cost' ? check.name : `${check.id} ${check.name}`}</td>
              <td className={cx(check.gap && styles['gap'])}>{check.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

export function ProjectSetup({ run, onStopped }: { readonly run: PaperRun; readonly onStopped: () => void }) {
  const { sessionHref } = useHost()
  return (
    <div className={styles['screen']} data-testid="paper-run" data-run={run.id} data-status={run.status}>
      <div className={styles['col']}>
        <header className={styles['head']}>
          <div>
            <h1 className={styles['title']}>{run.title}</h1>
            <p className={cx(styles['meta'], styles['projectPath'])}>{run.dir}</p>
          </div>
          <div className={styles['actions']}>
            <a className={styles['link']} href={sessionHref(run.session)}>Open project chat</a>
            {run.status === 'planning' && <StopButton id={run.id} onStopped={onStopped} />}
          </div>
        </header>
        <p className={styles['status']} data-testid="paper-status">
          <b>{run.status === 'stopped' ? 'Stopped' : 'Project setup'}</b>
        </p>
        {run.status === 'planning' && <p className={styles['meta']}>Review or send the setup message in the project chat.</p>}
      </div>
    </div>
  )
}

export function RunScreen({ id }: { readonly id: string }) {
  const { api, sessionHref } = useHost()
  const polled = usePolling(() => fetchTrajectory(api, id), (data) => (data === undefined || data.run.status === 'working' || data.run.status === 'waiting' ? LIVE_MS : IDLE_MS), id)
  const [opened, setOpened] = useState<Readonly<Record<string, boolean>>>({})
  const { width, ref: screen } = useWidth()
  const model = useMemo(() => (polled.data === undefined ? undefined : buildModel(polled.data.run, polled.data.trajectory)), [polled.data])
  if (model === undefined || polled.data === undefined) {
    return (
      <div className={styles['empty']}>
        {polled.error === undefined ? 'Loading the run' : <span role="alert" className={styles['error']}>{polled.error}</span>}
      </div>
    )
  }
  const { run } = polled.data
  const live = run.status === 'working' || run.status === 'waiting'
  return (
    <div className={styles['screen']} ref={screen} data-testid="paper-run" data-run={run.id} data-status={run.status}>
      <div className={styles['col']}>
        <header className={styles['head']}>
          <div>
            <h1 className={styles['title']}>{model.title}</h1>
            <p className={styles['meta']}>{model.meta}</p>
          </div>
          <div className={styles['actions']}>
            <a className={styles['link']} href={sessionHref(run.session)}>Ask about this run</a>
            {live && <StopButton id={run.id} onStopped={polled.reload} />}
          </div>
        </header>
        {polled.error !== undefined && <p className={styles['error']} role="alert">{`The view could not refresh: ${polled.error}`}</p>}
        <Status model={model} />
        {model.outputs.length > 0 && (
          <ul className={styles['outputs']} data-testid="paper-outputs">
            {model.outputs.map((output) => (
              <li key={output.name}>
                <span>{output.name}</span>
                {output.file ? <a href={fileHref(run.id, output.path)} target="_blank" rel="noreferrer">{output.path}</a> : <code>{output.path}</code>}
              </li>
            ))}
          </ul>
        )}
        {model.looseGates.map((gate) => <Decision key={gate.id} runId={run.id} dir={run.dir} gate={gate} onAnswered={polled.reload} />)}
        <Process
          runId={run.id}
          dir={run.dir}
          runSession={run.session}
          rows={model.rows}
          opened={opened}
          width={width}
          live={live}
          onToggle={(row, open) => { setOpened((previous) => ({ ...previous, [row]: open })) }}
          onSetAll={(open) => { setOpened(Object.fromEntries(withChildren(model.rows).map((row) => [row.id, open]))) }}
          onAnswered={polled.reload}
        />
        <Checks model={model} />
      </div>
    </div>
  )
}
