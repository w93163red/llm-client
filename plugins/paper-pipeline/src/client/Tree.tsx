import { ChevronDown, ChevronRight, LoaderCircle } from 'lucide-react'
import type { PaperGate } from '@mishu/protocol'
import { useHost } from '@mishu/plugin-client'
import { fileHref } from './api.ts'
import { Decision } from './Decision.tsx'
import { agentName } from './labels.ts'
import { stateWord } from './model.ts'
import type { Chip, Row } from './model.ts'
import { cx } from './cx.ts'
import styles from './tree.module.css'

export interface TreeProps {
  readonly runId: string
  readonly dir: string
  readonly rows: readonly Row[]
  readonly opened: Readonly<Record<string, boolean>>
  readonly onToggle: (id: string, open: boolean) => void
  readonly onAnswered: () => void
}

function Working() {
  return <LoaderCircle className={styles['spin']} aria-hidden />
}

function ChipView({ chip, session }: { readonly chip: Chip; readonly session: boolean }) {
  const { ui, sessionHref } = useHost()
  const text = session ? `${chip.agent === undefined ? 'Role' : agentName(chip.agent)} session` : chip.agent === undefined ? chip.label : `${chip.label}, ${agentName(chip.agent)}`
  const body = (
    <>
      {chip.agent !== undefined && <ui.AgentTile agent={chip.agent} size="sm" />}
      {text}
      {chip.live === 'working' && <Working />}
    </>
  )
  const live = chip.live === 'working' ? styles['isWorking'] : chip.live === 'needs-you' ? styles['isWaiting'] : undefined
  if (chip.session === undefined) return <span className={cx(styles['chip'], live)}>{body}</span>
  return <a className={cx(styles['chip'], styles['chipLink'], live)} href={sessionHref(chip.session)} title="Open this session" data-testid="paper-session-link">{body}</a>
}

function Chips({ row }: { readonly row: Row }) {
  if (row.made.length === 0 && row.judged.length === 0) return null
  const session = row.kind === 'session'
  return (
    <span className={styles['ses']}>
      {row.made.map((chip) => <ChipView key={chip.id} chip={chip} session={session} />)}
      {row.judged.length > 0 && (
        <span className={styles['judged']}>
          {row.made.length > 0 && <span className={styles['judgedBy']}>judged by</span>}
          {row.judged.map((chip) => <ChipView key={chip.id} chip={chip} session={session} />)}
        </span>
      )}
    </span>
  )
}

function Body({ row, props }: { readonly row: Row; readonly props: TreeProps }) {
  const { detail } = row
  return (
    <div className={styles['body']}>
      {row.gates.map((gate: PaperGate) => <Decision key={gate.id} runId={props.runId} dir={props.dir} gate={gate} onAnswered={props.onAnswered} />)}
      {detail?.note !== undefined && <p className={styles['note']}>{detail.note}</p>}
      {detail?.error !== undefined && <p className={styles['problem']}>{detail.error}</p>}
      {detail?.budget !== undefined && <p className={styles['budget']}>{`Budget ${detail.budget}`}</p>}
      {detail?.file !== undefined && (
        <p className={styles['files']}>
          <a href={fileHref(props.runId, detail.file)} target="_blank" rel="noreferrer">{detail.file}</a>
        </p>
      )}
    </div>
  )
}

function hasBody(row: Row): boolean {
  const { detail } = row
  return row.gates.length > 0 || detail?.note !== undefined || detail?.error !== undefined || detail?.budget !== undefined || detail?.file !== undefined
}

function RowView({ row, props }: { readonly row: Row; readonly props: TreeProps }) {
  const open = props.opened[row.id] ?? row.open
  const expandable = row.children.length > 0 || hasBody(row)
  const word = row.state === 'done' || row.state === 'next' ? row.result : row.kind === 'session' || row.kind === 'input' ? stateWord(row.state) : [stateWord(row.state), row.result].filter((part) => part !== '').join(', ')
  return (
    <li className={cx(styles['node'], styles[row.kind], styles[`s-${row.state}`])} data-testid="paper-row" data-row-id={row.id} data-kind={row.kind} data-state={row.state}>
      <div className={styles['r']}>
        {expandable ? (
          <button type="button" className={styles['toggle']} aria-expanded={open} aria-label={`${open ? 'Collapse' : 'Expand'} ${row.title}`} onClick={() => { props.onToggle(row.id, !open) }}>
            {open ? <ChevronDown /> : <ChevronRight />}
          </button>
        ) : (
          <span />
        )}
        <span className={styles['dot']} aria-hidden />
        <span className={styles['nm']}>
          {row.number !== undefined && <span className={styles['no']}>{row.number}</span>}
          {row.title}
          <Chips row={row} />
        </span>
        <span className={styles['res']}>{word}</span>
      </div>
      {open && expandable && <Body row={row} props={props} />}
      {open && row.children.length > 0 && (
        <ol>
          {row.children.map((child) => <RowView key={child.id} row={child} props={props} />)}
        </ol>
      )}
    </li>
  )
}

export function Tree(props: TreeProps) {
  return (
    <ol className={styles['tree']} aria-label="The pipeline, Table 1 of the ScientistTwo paper">
      {props.rows.map((row) => <RowView key={row.id} row={row} props={props} />)}
    </ol>
  )
}
