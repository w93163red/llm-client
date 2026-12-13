import { Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { PAPER_RUNS_PAGE } from '@mishu/protocol'
import type { PaperRun } from '@mishu/protocol'
import { useHost } from '@mishu/plugin-client'
import { fetchRuns, runHref, usePolling } from './api.ts'
import { cx } from './cx.ts'
import { ERROR } from './look.ts'
import { summaryOf } from './model.ts'
import { NewRun } from './NewRun.tsx'
import { ProjectSetup, RunScreen } from './RunScreen.tsx'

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
    <a
      className="group/item flex flex-col gap-px rounded-xl border border-transparent px-3 py-2 text-sm text-foreground no-underline outline-none transition-colors hover:bg-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 aria-[current=page]:bg-muted"
      href={runHref(run.id)}
      aria-current={selected ? 'page' : undefined}
      data-slot="item"
      data-testid="paper-run-item"
      data-run={run.id}
    >
      <span className="text-sm/5 font-medium [overflow-wrap:anywhere]">{run.title}</span>
      <span className={cx('text-xs/[18px] text-muted-foreground', run.status === 'waiting' && 'font-semibold text-(--business)')}>{summaryOf(run)}</span>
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
    <div className="@container flex min-h-0 min-w-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 bg-background text-foreground @max-[760px]:flex-col" data-testid="paper-runs">
        <ui.Pane id="paperRuns" className="paper-list flex min-h-0 flex-col border-r @max-[760px]:max-h-[200px] @max-[760px]:w-auto! @max-[760px]:border-r-0 @max-[760px]:border-b @max-[760px]:[&>[data-resize-id]]:hidden">
          <nav className="flex min-h-0 flex-1 flex-col" aria-label="Paper runs">
            <div className="flex h-11 items-center justify-between pr-2 pl-4 text-[13px] font-medium text-muted-foreground">
              <span>Runs</span>
              <ui.Button aria-label="New run" title="New run" onClick={() => { setCreating(true) }}>
                <Plus aria-hidden />
                New run
              </ui.Button>
            </div>
            <div className="flex flex-1 flex-col gap-0.5 overflow-auto px-2 pb-2">
              {list.map((run) => <RunItem key={run.id} run={run} selected={!showNew && run.id === current?.id} />)}
            </div>
            {runs.error !== undefined && <p className={cx(ERROR, 'm-2')} role="alert">{runs.error}</p>}
          </nav>
        </ui.Pane>
        <main className="flex min-w-0 flex-1 flex-col overflow-auto">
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
            <div className="p-8 text-[13px] text-muted-foreground">{runs.data === undefined ? 'Loading' : 'No run with that id.'}</div>
          )}
        </main>
      </div>
    </div>
  )
}
