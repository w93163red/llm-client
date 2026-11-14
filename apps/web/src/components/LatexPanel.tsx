import { AlertTriangle, CircleAlert, CircleCheck, LoaderCircle, Square } from 'lucide-react'
import { useState } from 'react'
import type { LatexEngine, LatexIssue, LatexState } from '@mishu/protocol'
import { useApi } from '../state/api-context.tsx'
import { useLatex } from '../state/useLatex.ts'
import { useWritingUi } from '../state/writing.tsx'
import { SourcePeek } from './SourcePeek.tsx'
import type { SourceTarget } from './SourcePeek.tsx'
import { cx } from '../lib/cx.ts'
import styles from './LatexPanel.module.css'

const ENGINES: readonly LatexEngine[] = ['pdflatex', 'xelatex', 'lualatex']
const ENGINE_SOURCE: Record<LatexState['build']['engineSource'], string> = {
  'magic-comment': 'set by a % !TEX program comment in the root file',
  session: 'chosen for this session',
  default: 'the default from Settings, Writing',
}

function elapsed(build: LatexState['build']): string {
  if (build.startedAt === null || build.finishedAt === null) return ''
  return ` in ${((build.finishedAt - build.startedAt) / 1000).toFixed(1)} s`
}

function IssueRow({ issue, selected, onPick }: { issue: LatexIssue; selected: boolean; onPick: (target: SourceTarget | null) => void }) {
  const target = issue.file !== null && issue.line !== null ? { path: issue.file, line: issue.line } : null
  const Icon = issue.level === 'error' ? CircleAlert : AlertTriangle
  return (
    <>
      <button
        type="button"
        className={cx(styles['issue'], styles[issue.level])}
        aria-pressed={selected}
        data-testid="latex-issue"
        data-level={issue.level}
        {...(target === null ? {} : { 'data-file': target.path, 'data-line': target.line })}
        onClick={() => { onPick(selected ? null : target) }}
      >
        <Icon aria-hidden />
        <span className={styles['msg']}>{issue.message}</span>
        <span className={styles['where']}>{target === null ? '' : `${target.path}:${String(target.line)}`}</span>
      </button>
      {selected && issue.detail !== undefined && <pre className={styles['detail']}>{issue.detail}</pre>}
    </>
  )
}

export function LatexPanel({ sessionId }: { sessionId: string }) {
  const api = useApi()
  const { openPdf } = useWritingUi()
  const { state, error, build, cancel } = useLatex(api, sessionId)
  const [picked, setPicked] = useState<{ readonly key: string; readonly target: SourceTarget } | null>(null)
  const [outputOpen, setOutputOpen] = useState(false)

  if (state === null) return <div className={styles['root']}><div className={styles['empty']}>{error ?? 'Looking for a LaTeX project'}</div></div>

  const { tools, project, build: current } = state
  const errors = current.issues.filter((issue) => issue.level === 'error')
  const warnings = current.issues.filter((issue) => issue.level === 'warning')
  const boxes = current.issues.filter((issue) => issue.level === 'box')
  const building = current.state === 'building'
  const pick = (key: string) => (target: SourceTarget | null) => { setPicked(target === null ? null : { key, target }) }
  const row = (issue: LatexIssue, index: number) => {
    const key = `${issue.level}:${String(index)}`
    return <IssueRow key={key} issue={issue} selected={picked?.key === key} onPick={pick(key)} />
  }

  return (
    <div className={styles['root']} data-testid="latex-panel">
      {!tools.available && (
        <div className={styles['note']} data-testid="tex-missing" role="status">{tools.hint}</div>
      )}
      {error !== null && <div className={styles['note']} role="alert">{error}</div>}
      {project === null ? (
        <div className={styles['empty']} data-testid="latex-no-project">
          No LaTeX project in this folder. A <code>.tex</code> file with <code>\documentclass</code>, a <code>latexmkrc</code> or a <code>% !TEX root</code> comment starts one.
        </div>
      ) : (
        <>
          <div className={styles['head']}>
            {project.roots.length > 1 && (
              <select className={styles['select']} aria-label="Root file" data-testid="latex-root" value={state.root ?? ''} disabled={building} onChange={(event) => { build({ root: event.target.value }) }}>
                {project.roots.map((root) => <option key={root.path} value={root.path}>{root.path}</option>)}
              </select>
            )}
            {project.roots.length === 1 && <span className={styles['where']} data-testid="latex-root-name">{project.roots[0]?.path}</span>}
            <select
              className={styles['select']}
              aria-label="LaTeX engine"
              data-testid="latex-engine"
              title={ENGINE_SOURCE[current.engineSource]}
              value={current.engine}
              disabled={building || current.engineSource === 'magic-comment'}
              onChange={(event) => { build({ engine: event.target.value as LatexEngine }) }}
            >
              {ENGINES.map((engine) => <option key={engine} value={engine}>{engine}</option>)}
            </select>
            {building ? (
              <button type="button" className={styles['plain']} data-testid="latex-cancel" onClick={cancel}><Square width={11} height={11} aria-hidden /> Cancel</button>
            ) : (
              <button type="button" className={styles['primary']} data-testid="latex-build" disabled={!tools.available} onClick={() => { build() }}>Build</button>
            )}
            {current.pdf !== null && <button type="button" className={styles['plain']} data-testid="latex-show-pdf" onClick={() => { if (current.pdf !== null) openPdf(current.pdf.path) }}>Show PDF</button>}
          </div>
          <div className={styles['status']} data-testid="latex-status" data-state={current.state} role="status">
            {building ? (
              <><LoaderCircle className={styles['spin']} aria-hidden /> Building with {current.engine}</>
            ) : current.state === 'ok' ? (
              <><CircleCheck className={styles['ok']} aria-hidden /> Built{elapsed(current)}{warnings.length > 0 ? `, ${String(warnings.length)} ${warnings.length === 1 ? 'warning' : 'warnings'}` : ''}</>
            ) : current.state === 'failed' ? (
              <><CircleAlert className={styles['bad']} aria-hidden /> Build failed{elapsed(current)}, {errors.length} {errors.length === 1 ? 'error' : 'errors'}</>
            ) : current.state === 'cancelled' ? (
              'Build cancelled'
            ) : (
              !tools.available ? 'Not built yet.' : state.settings.autoBuild ? 'Not built yet. It builds when a .tex, .bib, .sty or .cls file changes.' : 'Not built yet. Auto build is off in Settings, Writing.'
            )}
          </div>
          {errors.length > 0 && <div className={styles['group']}>Errors</div>}
          <div className={styles['list']}>{current.issues.map((issue, index) => ({ issue, index })).filter(({ issue }) => issue.level === 'error').map(({ issue, index }) => row(issue, index))}</div>
          {warnings.length > 0 && <div className={styles['group']}>Warnings</div>}
          <div className={styles['list']}>{current.issues.map((issue, index) => ({ issue, index })).filter(({ issue }) => issue.level === 'warning').map(({ issue, index }) => row(issue, index))}</div>
          {boxes.length > 0 && (
            <details className={styles['boxes']} data-testid="latex-boxes">
              <summary>{`${String(boxes.length)} overfull or underfull ${boxes.length === 1 ? 'box' : 'boxes'}`}</summary>
              {current.issues.map((issue, index) => ({ issue, index })).filter(({ issue }) => issue.level === 'box').map(({ issue, index }) => row(issue, index))}
            </details>
          )}
          {picked !== null && <SourcePeek sessionId={sessionId} target={picked.target} onClose={() => { setPicked(null) }} />}
          {current.output !== '' && (
            <details className={styles['boxes']} open={outputOpen} onToggle={(event) => { setOutputOpen(event.currentTarget.open) }}>
              <summary>Build output</summary>
              {outputOpen && <pre className={styles['output']} data-testid="latex-output">{current.output}</pre>}
            </details>
          )}
        </>
      )}
    </div>
  )
}
