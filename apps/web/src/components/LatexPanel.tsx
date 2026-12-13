import { AlertTriangle, CircleAlert, CircleCheck, LoaderCircle, Square } from 'lucide-react'
import { useState } from 'react'
import type { LatexEngine, LatexIssue, LatexState } from '@mishu/protocol'
import { useApi } from '../state/api-context.tsx'
import { useLatex } from '../state/useLatex.ts'
import { useWritingUi } from '../state/writing.tsx'
import { SourcePeek } from './SourcePeek.tsx'
import type { SourceTarget } from './SourcePeek.tsx'
import { cn } from '../lib/utils.ts'
import { Select } from './Fields.tsx'
import { Alert } from './ui/alert.tsx'
import { Button } from './ui/button.tsx'
import { CodeBlock, CodeBlockContent } from './ui/code-block.tsx'

const WHERE = 'font-mono text-xs/[19px] whitespace-nowrap text-muted-foreground'
const ROOT = 'flex min-h-0 flex-1 flex-col overflow-auto bg-background'
const GROUP = 'px-2.5 pt-2.5 pb-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase'
const SUMMARY = 'cursor-pointer px-2.5 py-1.5 text-[13px] text-muted-foreground'
const EMPTY = 'px-5 py-6 text-[13px]/5 text-muted-foreground'
const LEVEL_ICON = { error: 'text-destructive', warning: 'text-(--warn)', box: 'text-muted-foreground' } as const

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
        className={cn('grid w-full cursor-pointer grid-cols-[16px_1fr_auto] items-start gap-2 px-2.5 py-1.5 text-left text-[13px]/[19px] text-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset', selected && 'bg-accent')}
        aria-pressed={selected}
        data-testid="latex-issue"
        data-level={issue.level}
        {...(target === null ? {} : { 'data-file': target.path, 'data-line': target.line })}
        onClick={() => { onPick(selected ? null : target) }}
      >
        <Icon aria-hidden className={cn('mt-[3px] size-3.5', LEVEL_ICON[issue.level])} />
        <span className="min-w-0 [overflow-wrap:anywhere]">{issue.message}</span>
        <span className={WHERE}>{target === null ? '' : `${target.path}:${String(target.line)}`}</span>
      </button>
      {selected && issue.detail !== undefined && <pre className="mt-0.5 mr-2.5 mb-1.5 ml-8.5 font-mono text-[11px]/4 wrap-anywhere whitespace-pre-wrap text-muted-foreground">{issue.detail}</pre>}
    </>
  )
}

export function LatexPanel({ sessionId }: { sessionId: string }) {
  const api = useApi()
  const { openPdf } = useWritingUi()
  const { state, error, build, cancel } = useLatex(api, sessionId)
  const [picked, setPicked] = useState<{ readonly key: string; readonly target: SourceTarget } | null>(null)
  const [outputOpen, setOutputOpen] = useState(false)

  if (state === null) return <div className={ROOT}><div className={EMPTY}>{error ?? 'Looking for a LaTeX project'}</div></div>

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
    <div className={ROOT} data-testid="latex-panel">
      {!tools.available && (
        <Alert className="m-2 w-auto bg-(--warn-tertiary) px-3 py-2.5 text-[12.5px]/[19px] text-foreground" data-testid="tex-missing" role="status">{tools.hint}</Alert>
      )}
      {error !== null && <Alert variant="destructive" className="m-2 w-auto px-3 py-2.5 text-[12.5px]/[19px]">{error}</Alert>}
      {project === null ? (
        <div className={EMPTY} data-testid="latex-no-project">
          No LaTeX project in this folder. A <code className="text-foreground/80">.tex</code> file with <code className="text-foreground/80">\documentclass</code>, a <code className="text-foreground/80">latexmkrc</code> or a <code className="text-foreground/80">% !TEX root</code> comment starts one.
        </div>
      ) : (
        <>
          <div className="flex flex-none flex-wrap items-center gap-1.5 border-b p-2">
            {project.roots.length > 1 && (
              <Select className="h-7 max-w-full" aria-label="Root file" data-testid="latex-root" value={state.root ?? ''} disabled={building} onChange={(event) => { build({ root: event.target.value }) }}>
                {project.roots.map((root) => <option key={root.path} value={root.path}>{root.path}</option>)}
              </Select>
            )}
            {project.roots.length === 1 && <span className={WHERE} data-testid="latex-root-name">{project.roots[0]?.path}</span>}
            <Select
              className="h-7 max-w-full"
              aria-label="LaTeX engine"
              data-testid="latex-engine"
              title={ENGINE_SOURCE[current.engineSource]}
              value={current.engine}
              disabled={building || current.engineSource === 'magic-comment'}
              onChange={(event) => { build({ engine: event.target.value as LatexEngine }) }}
            >
              {ENGINES.map((engine) => <option key={engine} value={engine}>{engine}</option>)}
            </Select>
            {building ? (
              <Button variant="secondary" size="sm" data-testid="latex-cancel" onClick={cancel}><Square className="size-[11px]" aria-hidden /> Cancel</Button>
            ) : (
              <Button size="sm" data-testid="latex-build" disabled={!tools.available} onClick={() => { build() }}>Build</Button>
            )}
            {current.pdf !== null && <Button variant="secondary" size="sm" data-testid="latex-show-pdf" onClick={() => { if (current.pdf !== null) openPdf(current.pdf.path) }}>Show PDF</Button>}
          </div>
          <div className="flex items-center gap-2 px-2.5 py-2 text-[13px]/5 text-muted-foreground [&_svg]:size-3.5 [&_svg]:flex-none" data-testid="latex-status" data-state={current.state} role="status">
            {building ? (
              <><LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden /> Building with {current.engine}</>
            ) : current.state === 'ok' ? (
              <><CircleCheck className="text-(--success)" aria-hidden /> Built{elapsed(current)}{warnings.length > 0 ? `, ${String(warnings.length)} ${warnings.length === 1 ? 'warning' : 'warnings'}` : ''}</>
            ) : current.state === 'failed' ? (
              <><CircleAlert className="text-destructive" aria-hidden /> Build failed{elapsed(current)}, {errors.length} {errors.length === 1 ? 'error' : 'errors'}</>
            ) : current.state === 'cancelled' ? (
              'Build cancelled'
            ) : (
              !tools.available ? 'Not built yet.' : state.settings.autoBuild ? 'Not built yet. It builds when a .tex, .bib, .sty or .cls file changes.' : 'Not built yet. Auto build is off in Settings, Writing.'
            )}
          </div>
          {errors.length > 0 && <div className={GROUP}>Errors</div>}
          <div className="flex flex-col">{current.issues.map((issue, index) => ({ issue, index })).filter(({ issue }) => issue.level === 'error').map(({ issue, index }) => row(issue, index))}</div>
          {warnings.length > 0 && <div className={GROUP}>Warnings</div>}
          <div className="flex flex-col">{current.issues.map((issue, index) => ({ issue, index })).filter(({ issue }) => issue.level === 'warning').map(({ issue, index }) => row(issue, index))}</div>
          {boxes.length > 0 && (
            <details className="my-1" data-testid="latex-boxes">
              <summary className={SUMMARY}>{`${String(boxes.length)} overfull or underfull ${boxes.length === 1 ? 'box' : 'boxes'}`}</summary>
              {current.issues.map((issue, index) => ({ issue, index })).filter(({ issue }) => issue.level === 'box').map(({ issue, index }) => row(issue, index))}
            </details>
          )}
          {picked !== null && <SourcePeek sessionId={sessionId} target={picked.target} onClose={() => { setPicked(null) }} />}
          {current.output !== '' && (
            <details className="my-1" open={outputOpen} onToggle={(event) => { setOutputOpen(event.currentTarget.open) }}>
              <summary className={SUMMARY}>Build output</summary>
              {outputOpen && (
                <CodeBlock size="sm" className="mr-2 mb-2 ml-2 w-auto">
                  <CodeBlockContent wrap className="max-h-56 text-[11px]/4" data-testid="latex-output">{current.output}</CodeBlockContent>
                </CodeBlock>
              )}
            </details>
          )}
        </>
      )}
    </div>
  )
}
