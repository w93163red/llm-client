import { useLayoutEffect, useMemo, useState } from 'react'
import { Check, LoaderCircle, Minus } from 'lucide-react'
import type { PaperRun } from '@mishu/protocol'
import { useHost } from '@mishu/plugin-client'
import { fetchTrajectory, fileHref, messageOf, stopRun, usePolling } from './api.ts'
import { Decision } from './Decision.tsx'
import { buildModel } from './model.ts'
import type { Row, RunModel } from './model.ts'
import { Process } from './Process.tsx'
import { cx } from './cx.ts'
import { CARD, ERROR, LINK, SPIN } from './look.ts'

const SCREEN = '@container min-w-0 flex-1'
const COL = 'mx-auto max-w-[840px] px-8 pt-8 pb-16 @max-[600px]:px-4 @max-[600px]:pt-5 @max-[600px]:pb-12 has-[[data-lanes=true]]:max-w-[1160px] has-[[data-lanes=true]]:min-w-[calc(420px+288px+64px)]'
const HEAD = 'flex flex-wrap items-start justify-between gap-4'
const TITLE = 'm-0 text-xl/[30px] font-medium'
const META = 'm-0 mt-1 text-[13px]/5 text-muted-foreground'
const ACTIONS = 'flex flex-wrap items-center gap-3 text-[13px]'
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
    <span className="inline-flex flex-wrap items-center gap-2 text-muted-foreground">
      <span>Stop this run and its sessions?</span>
      <ui.Button tone="danger" data-testid="paper-stop-confirm" onClick={() => { void stop() }}>Stop</ui.Button>
      <ui.Button onClick={() => { setAsking(false) }}>Keep running</ui.Button>
      {error !== undefined && <span className="text-destructive" role="alert">{error}</span>}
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
  const { sessionHref, ui } = useHost()
  const { status } = model
  return (
    <p className={cx(CARD, 'mt-4 mb-0 flex items-start gap-2 px-4 py-3 text-[15px]/6 data-[tone=waiting]:ring-(--business)/40')} data-testid="paper-status" data-tone={status.tone}>
      {status.tone === 'running' && <LoaderCircle className={cx(SPIN, 'mt-[5px] size-3.5')} aria-hidden />}
      <span>
        <b className={cx('font-semibold', status.tone === 'waiting' && 'text-(--business)')}>{status.bold}</b>
        {status.text === '' ? '' : ` ${status.text}`}
      </span>
      {status.session !== undefined && <a className={cx(LINK, 'ml-auto pl-3 text-sm whitespace-nowrap')} href={sessionHref(status.session)}>Open its session</a>}
      {status.tone === 'waiting' && status.session === undefined && <ui.Button className="ml-auto" onClick={goToDecision}>Go to the decision</ui.Button>}
    </p>
  )
}

function Checks({ model }: { readonly model: RunModel }) {
  return (
    <section className={cx(CARD, 'mt-8 px-4 py-3')}>
      <h2 className="m-0 mb-1 text-[15px]/[22px] font-medium">Checks</h2>
      <table className="w-full border-collapse text-[13px]/5" data-testid="paper-checks">
        <tbody>
          {model.checks.map((check) => (
            <tr key={check.id} className="border-t first:border-t-0">
              <td className="w-[220px] py-2 align-top text-foreground max-[600px]:w-[120px]">
                <span className="inline-flex items-start gap-2">
                  {check.gap ? <Minus className="mt-[3px] size-3.5 flex-none text-muted-foreground" aria-hidden /> : <Check className="mt-[3px] size-3.5 flex-none text-foreground" aria-hidden />}
                  {check.id === 'cost' ? check.name : `${check.id} ${check.name}`}
                </span>
              </td>
              <td className={cx('py-2 align-top tabular-nums', check.gap ? 'text-muted-foreground/70' : 'text-muted-foreground')}>{check.value}</td>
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
    <div className={SCREEN} data-testid="paper-run" data-run={run.id} data-status={run.status}>
      <div className={COL}>
        <header className={HEAD}>
          <div>
            <h1 className={TITLE}>{run.title}</h1>
            <p className={cx(META, '[overflow-wrap:anywhere]')}>{run.dir}</p>
          </div>
          <div className={ACTIONS}>
            <a className={LINK} href={sessionHref(run.session)}>Open project chat</a>
            {run.status === 'planning' && <StopButton id={run.id} onStopped={onStopped} />}
          </div>
        </header>
        <p className={cx(CARD, 'mt-4 mb-0 flex items-start gap-2 px-4 py-3 text-[15px]/6')} data-testid="paper-status">
          <b className="font-semibold">{run.status === 'stopped' ? 'Stopped' : 'Project setup'}</b>
        </p>
        {run.status === 'planning' && <p className={META}>Review or send the setup message in the project chat.</p>}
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
      <div className="p-8 text-[13px] text-muted-foreground">
        {polled.error === undefined ? 'Loading the run' : <span role="alert" className="text-destructive">{polled.error}</span>}
      </div>
    )
  }
  const { run } = polled.data
  const live = run.status === 'working' || run.status === 'waiting'
  return (
    <div className={SCREEN} ref={screen} data-testid="paper-run" data-run={run.id} data-status={run.status}>
      <div className={COL}>
        <header className={HEAD}>
          <div>
            <h1 className={TITLE}>{model.title}</h1>
            <p className={META}>{model.meta}</p>
          </div>
          <div className={ACTIONS}>
            <a className={LINK} href={sessionHref(run.session)}>Ask about this run</a>
            {live && <StopButton id={run.id} onStopped={polled.reload} />}
          </div>
        </header>
        {polled.error !== undefined && <p className={cx(ERROR, 'mt-3 mb-0')} role="alert">{`The view could not refresh: ${polled.error}`}</p>}
        <Status model={model} />
        {model.outputs.length > 0 && (
          <ul className={cx(CARD, 'm-0 mt-3 list-none px-4 py-2.5 text-[13px]/[22px]')} data-testid="paper-outputs">
            {model.outputs.map((output) => (
              <li key={output.name} className="grid grid-cols-[72px_minmax(0,1fr)] gap-2">
                <span className="text-muted-foreground">{output.name}</span>
                {output.file ? <a className={cx(LINK, 'text-xs/[22px] [overflow-wrap:anywhere]')} href={fileHref(run.id, output.path)} target="_blank" rel="noreferrer">{output.path}</a> : <code className="text-xs/[22px] text-muted-foreground [overflow-wrap:anywhere]">{output.path}</code>}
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
