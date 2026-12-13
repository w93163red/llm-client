import { ChevronDown, ChevronRight, LoaderCircle } from 'lucide-react'
import type { PaperGate } from '@mishu/protocol'
import { useHost } from '@mishu/plugin-client'
import { fileHref } from './api.ts'
import { Decision } from './Decision.tsx'
import { agentName } from './labels.ts'
import { stateWord } from './model.ts'
import type { Chip, Row } from './model.ts'
import { cx } from './cx.ts'
import { LINK, SPIN } from './look.ts'

export interface TreeProps {
  readonly runId: string
  readonly dir: string
  readonly rows: readonly Row[]
  readonly opened: Readonly<Record<string, boolean>>
  readonly onToggle: (id: string, open: boolean) => void
  readonly onAnswered: () => void
  readonly selectedRow?: string | undefined
  readonly hoveredRow?: string | undefined
  readonly focusRows?: ReadonlySet<string> | undefined
  readonly overview?: boolean
  readonly onHover?: (rowId: string | undefined) => void
}

function Working() {
  return <LoaderCircle className={cx(SPIN, 'size-3')} aria-hidden />
}

function ChipView({ chip, inherit }: { readonly chip: Chip; readonly inherit: boolean }) {
  const { ui, sessionHref } = useHost()
  const text = chip.agent === undefined ? chip.label : `${chip.label}, ${agentName(chip.agent)}`
  const body = (
    <>
      {chip.agent !== undefined && <ui.AgentTile agent={chip.agent} size="sm" />}
      {text}
      {chip.live === 'working' && <Working />}
    </>
  )
  const tone = inherit ? 'text-inherit' : chip.live === 'working' || chip.live === 'needs-you' ? 'text-(--business)' : 'text-muted-foreground'
  const className = cx('inline-flex items-center gap-[5px] no-underline', tone, chip.live === 'needs-you' && 'font-semibold')
  if (chip.session === undefined) return <span className={className}>{body}</span>
  return <a className={cx(className, 'hover:text-foreground')} href={sessionHref(chip.session)} title="Open this session" data-testid="paper-session-link">{body}</a>
}

function Chips({ row, hidden }: { readonly row: Row; readonly hidden: boolean }) {
  if (row.made.length === 0 && row.judged.length === 0) return null
  const inherit = row.kind === 'session'
  return (
    <span className={cx(hidden ? 'hidden' : 'inline-flex', 'flex-wrap items-center gap-x-1.5 align-top font-normal', inherit ? 'text-inherit' : 'ml-2.5 text-xs/[22px] text-muted-foreground')}>
      {row.made.map((chip) => <ChipView key={chip.id} chip={chip} inherit={inherit} />)}
      {row.judged.length > 0 && (
        <span className="inline-flex items-center gap-x-1.5 whitespace-nowrap">
          {row.made.length > 0 && <span className="text-muted-foreground/80">judged by</span>}
          {row.judged.map((chip) => <ChipView key={chip.id} chip={chip} inherit={inherit} />)}
        </span>
      )}
    </span>
  )
}

function Body({ row, props }: { readonly row: Row; readonly props: TreeProps }) {
  const { detail } = row
  const quiet = props.overview === true
  return (
    <div className="pt-0.5 pb-2.5 pl-11 text-[13px]/5 text-muted-foreground @max-[600px]:pl-9 [&_p]:m-0 [&_p]:mb-1.5">
      {row.gates.map((gate: PaperGate) => <Decision key={gate.id} runId={props.runId} dir={props.dir} gate={gate} onAnswered={props.onAnswered} />)}
      {detail?.note !== undefined && !quiet && <p className="[overflow-wrap:anywhere]">{detail.note}</p>}
      {detail?.error !== undefined && <p className="text-destructive">{detail.error}</p>}
      {detail?.budget !== undefined && !quiet && <p className="tabular-nums">{`Budget ${detail.budget}`}</p>}
      {detail?.file !== undefined && !quiet && (
        <p>
          <a className={cx(LINK, 'text-xs/[18px] [overflow-wrap:anywhere]')} href={fileHref(props.runId, detail.file)} target="_blank" rel="noreferrer">{detail.file}</a>
        </p>
      )}
    </div>
  )
}

const namedByChip = (row: Row): boolean => row.kind === 'session' && row.made.length > 0 && row.state !== 'next'

function hasBody(row: Row): boolean {
  const { detail } = row
  return row.gates.length > 0 || detail?.note !== undefined || detail?.error !== undefined || detail?.budget !== undefined || detail?.file !== undefined
}

const DOT: Readonly<Record<Row['state'], string>> = {
  done: 'bg-foreground',
  next: 'bg-background shadow-[inset_0_0_0_1.5px_var(--border-l4)]',
  now: 'bg-(--business)',
  waiting: 'bg-(--business)',
  problem: 'bg-destructive',
  stopped: 'bg-background shadow-[inset_0_0_0_1.5px_var(--muted-foreground)]',
}

const TEXT: Readonly<Record<Row['state'], string>> = {
  done: 'text-foreground',
  next: 'text-muted-foreground',
  now: 'text-(--business)',
  waiting: 'text-(--business)',
  problem: 'text-foreground',
  stopped: 'text-foreground',
}

function RowView({ row, props }: { readonly row: Row; readonly props: TreeProps }) {
  const open = props.opened[row.id] ?? row.open
  const expandable = row.children.length > 0 || hasBody(row)
  const overview = props.overview === true
  const faded = props.focusRows !== undefined && !props.focusRows.has(row.id) && row.kind !== 'group' && row.kind !== 'pass'
  const word = row.state === 'done' || row.state === 'next' ? row.result : row.kind === 'session' || row.kind === 'input' ? stateWord(row.state) : [stateWord(row.state), row.result].filter((part) => part !== '').join(', ')
  const heading = row.kind === 'group' || row.kind === 'pass'
  const dot = row.kind === 'input' && (row.state === 'done' || row.state === 'next') ? 'bg-(--label-caption)' : DOT[row.state]
  return (
    <li className={cx('m-0', heading && (overview ? 'mt-1' : 'mt-2'))} data-testid="paper-row" data-row-id={row.id} data-kind={row.kind} data-state={row.state}>
      <div
        className={cx(
          'grid grid-cols-[16px_12px_minmax(0,1fr)_auto] items-start gap-x-2 rounded-md transition-opacity @max-[600px]:grid-cols-[16px_12px_minmax(0,1fr)]',
          overview ? 'py-px' : 'py-[3px]',
          props.hoveredRow === row.id && 'bg-muted/60',
          props.selectedRow === row.id && 'bg-muted',
          faded && 'opacity-[.42]',
        )}
        data-row={row.id}
      >
        {expandable ? (
          <button type="button" className="flex h-[22px] w-4 items-center justify-center rounded-sm text-(--label-caption) outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/30" aria-expanded={open} aria-label={`${open ? 'Collapse' : 'Expand'} ${row.title}`} onClick={() => { props.onToggle(row.id, !open) }}>
            {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          </button>
        ) : (
          <span />
        )}
        <span className={cx('mt-[5px] size-3 rounded-full', dot)} aria-hidden data-dot={row.id} />
        <span className={cx('min-w-0 text-sm/[22px] [overflow-wrap:anywhere]', TEXT[row.state], heading && 'font-semibold')} data-testid="paper-row-name">
          {row.number !== undefined && <span className="mr-2 text-muted-foreground tabular-nums">{row.number}</span>}
          {namedByChip(row) ? null : row.title}
          <Chips row={row} hidden={row.state === 'next' || (overview && row.kind !== 'session')} />
        </span>
        <span className={cx('pl-4 text-right text-[13px]/[22px] tabular-nums @max-[600px]:col-start-3 @max-[600px]:pl-0 @max-[600px]:text-left @max-[600px]:text-xs/[18px]', row.state === 'problem' ? 'text-destructive' : row.state === 'now' || row.state === 'waiting' ? 'text-(--business)' : 'text-muted-foreground', row.state === 'waiting' && 'font-semibold')}>{word}</span>
      </div>
      {open && expandable && <Body row={row} props={props} />}
      {open && row.children.length > 0 && (
        <ol className="m-0 ml-[29px] list-none border-l-[1.5px] p-0 @max-[600px]:ml-[21px]">
          {row.children.map((child) => <RowView key={child.id} row={child} props={props} />)}
        </ol>
      )}
    </li>
  )
}

export function Tree(props: TreeProps) {
  return (
    <ol
      className="m-0 list-none p-0 pt-2.5"
      aria-label="The pipeline, Table 1 of the ScientistTwo paper"
      onMouseOver={(event) => { props.onHover?.((event.target as Element).closest('[data-row]')?.getAttribute('data-row') ?? undefined) }}
      onMouseLeave={() => { props.onHover?.(undefined) }}
    >
      {props.rows.map((row) => <RowView key={row.id} row={row} props={props} />)}
    </ol>
  )
}
