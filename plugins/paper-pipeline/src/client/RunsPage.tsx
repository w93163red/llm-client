import { Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { PAPER_RUNS_PAGE } from '@mishu/protocol'
import type { PaperRun } from '@mishu/protocol'
import { useHost } from '@mishu/plugin-client'
import { fetchRuns, runHref, usePolling } from './api.ts'
import { cx } from './cx.ts'
import { summaryOf } from './model.ts'
import { NewRun } from './NewRun.tsx'
import { ProjectSetup, RunScreen } from './RunScreen.tsx'
import styles from './page.module.css'

const PREFIX = `${PAPER_RUNS_PAGE}/`
const LIST_MS = 2000

function selectedId(): string | undefined {
  const { hash } = window.location
  if (!hash.startsWith(PREFIX)) return undefined
  const id = decodeURIComponent(hash.slice(PREFIX.length).split('/')[0] ?? '')
  return id === '' ? undefined : id
}

function useSelected(): string | undefined {
  const [id, setId] = useState(selectedId)
  useEffect(() => {
    const onChange = (): void => { setId(selectedId()) }
    window.addEventListener('hashchange', onChange)
    return () => { window.removeEventListener('hashchange', onChange) }
  }, [])
  return id
}

function RunItem({ run, selected }: { readonly run: PaperRun; readonly selected: boolean }) {
  return (
    <a className={cx(styles['item'], selected && styles['selected'])} href={runHref(run.id)} aria-current={selected ? 'page' : undefined} data-testid="paper-run-item" data-run={run.id}>
      <span className={styles['name']}>{run.title}</span>
      <span className={cx(styles['sub'], run.status === 'waiting' && styles['waiting'])}>{summaryOf(run)}</span>
    </a>
  )
}

export function RunsPage() {
  const { api, ui } = useHost()
  const runs = usePolling(() => fetchRuns(api), () => LIST_MS, 'runs')
  const chosen = useSelected()
  const [creating, setCreating] = useState(false)
  const list = [...(runs.data ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const current = list.find((run) => run.id === chosen) ?? (chosen === undefined ? list[0] : undefined)
  const showNew = creating || (runs.data !== undefined && list.length === 0)
  return (
    <div className={styles['root']}>
      <div className={styles['page']} data-testid="paper-runs">
        <ui.Pane id="paperRuns" className={styles['list']}>
          <nav className={styles['listNav']} aria-label="Paper runs">
            <div className={styles['top']}>
              <span>Runs</span>
              <button type="button" className={styles['new']} aria-label="New run" title="New run" onClick={() => { setCreating(true) }}>
                <Plus />
              </button>
            </div>
            <div className={styles['items']}>
              {list.map((run) => <RunItem key={run.id} run={run} selected={!showNew && run.id === current?.id} />)}
            </div>
            {runs.error !== undefined && <p className={styles['error']} role="alert">{runs.error}</p>}
          </nav>
        </ui.Pane>
        <main className={styles['main']}>
          {showNew ? (
            <NewRun
              onStarted={(id) => {
                setCreating(false)
                runs.reload()
                window.location.hash = runHref(id)
              }}
            />
          ) : current !== undefined ? (
            current.source === undefined ? <RunScreen key={current.id} id={current.id} /> : <ProjectSetup key={current.id} run={current} onStopped={runs.reload} />
          ) : (
            <div className={styles['blank']}>{runs.data === undefined ? 'Loading' : 'No run with that id.'}</div>
          )}
        </main>
      </div>
    </div>
  )
}
