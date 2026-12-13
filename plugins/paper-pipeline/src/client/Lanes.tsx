import { LoaderCircle, User, X } from 'lucide-react'
import type { KeyboardEvent, ReactNode } from 'react'
import { useHost } from '@mishu/plugin-client'
import { fileHref } from './api.ts'
import { Mark } from './Glyph.tsx'
import { edgePath, lanesWidth, laneCenter, nodeX, OVERVIEW_SCALE, LANE_W, railPath } from './geometry.ts'
import { agentName } from './labels.ts'
import { detailOf, formatDuration, LANE_NAMES, LANES, nodeLabel } from './lanes.ts'
import type { LaneEdge, LaneGraph, LaneHead, LaneId, LaneNode } from './lanes.ts'
import { cx } from './cx.ts'
import { LINK, POPUP, SPIN } from './look.ts'
import styles from './lanes.module.css'

export function LaneHeads({ heads, focus, onFocus }: { readonly heads: readonly LaneHead[]; readonly focus: LaneId | undefined; readonly onFocus: (lane: LaneId) => void }) {
  const { ui } = useHost()
  return (
    <div className="flex" role="group" aria-label="Lanes, one per role that acts" style={{ width: lanesWidth() }}>
      {heads.map((head) => {
        const running = head.status === 'Running'
        const who = head.role === undefined ? '' : head.agent === undefined ? head.role : `${head.role}, ${agentName(head.agent)}`
        return (
          <button
            key={head.lane}
            type="button"
            className={cx('flex flex-col items-center justify-center gap-[3px] rounded-t-md pt-2 pb-[7px] text-center outline-none transition-opacity hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30 aria-pressed:shadow-[inset_0_-2px_0_var(--foreground)]', focus !== undefined && focus !== head.lane && 'opacity-45')}
            style={{ width: LANE_W }}
            aria-pressed={focus === head.lane}
            title={`${head.name}${who === '' ? '' : `: ${who}`}. Click to focus this lane.`}
            data-testid="paper-lane-head"
            data-lane={head.lane}
            data-status={head.status}
            onClick={() => { onFocus(head.lane) }}
          >
            <span className="text-xs/4 font-semibold text-foreground">{head.name}</span>
            <span className="inline-flex h-4 items-center gap-[3px] text-muted-foreground">
              {head.lane === 'you' ? <User className="size-3.5" aria-hidden /> : head.agent !== undefined && <ui.AgentTile agent={head.agent} size="sm" />}
              {running && <LoaderCircle className={cx(SPIN, 'size-[11px]')} aria-hidden />}
            </span>
            <span className={cx('text-[11px]/[14px] whitespace-nowrap', head.status === 'Failed' ? 'text-destructive' : running || head.status === 'Waiting' ? 'text-(--business)' : 'text-muted-foreground', head.status === 'Waiting' && 'font-semibold')}>{head.status}</span>
          </button>
        )
      })}
    </div>
  )
}

export interface CanvasProps {
  readonly graph: LaneGraph
  readonly ys: ReadonlyMap<string, number>
  readonly height: number
  readonly focus: LaneId | undefined
  readonly selected: string | undefined
  readonly hovered: string | undefined
  readonly arriving: ReadonlySet<string>
  readonly overview: boolean
  readonly onSelect: (id: string) => void
  readonly onHover: (rowId: string | undefined) => void
}

const scoreWord = (node: LaneNode): string | undefined => (node.best === undefined || node.last === undefined ? undefined : node.best === node.last ? String(node.best) : `${String(node.best)}/${String(node.last)}`)

function onKey(event: KeyboardEvent, select: () => void): void {
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  select()
}

export function LaneCanvas({ graph, ys, height, focus, selected, hovered, arriving, overview, onSelect, onHover }: CanvasProps) {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]))
  const pos = (node: LaneNode): { x: number; y: number } | undefined => {
    const y = ys.get(node.rowId)
    return y === undefined ? undefined : { x: nodeX(node), y }
  }
  const leaders = new Map<number, number>()
  for (const node of graph.nodes) {
    const p = pos(node)
    if (p === undefined) continue
    const key = Math.round(p.y)
    leaders.set(key, Math.min(leaders.get(key) ?? Number.POSITIVE_INFINITY, p.x))
  }
  const dimmed = (id: string): boolean => focus !== undefined && byId.get(id)?.lane !== focus
  const bandY = hovered === undefined ? undefined : ys.get(hovered)
  const edgeDim = (edge: LaneEdge): boolean => focus !== undefined && dimmed(edge.from) && dimmed(edge.to)
  return (
    <svg className="absolute top-0 left-0 overflow-visible" width={lanesWidth()} height={height} aria-hidden={false} role="group" aria-label="Task lanes" data-testid="paper-lanes">
      {LANES.map((lane) => <line key={lane} className={cx(styles['railBg'], focus === lane && styles['railFocus'])} x1={laneCenter(lane)} x2={laneCenter(lane)} y1={0} y2={height} />)}
      {[...leaders].map(([y, x]) => <line key={y} className={styles['leader']} x1={0} x2={Math.max(0, x - 13)} y1={y} y2={y} />)}
      {bandY !== undefined && <rect className={styles['band']} x={0} y={bandY - 13} width={lanesWidth()} height={26} rx={6} />}
      <g>
        {graph.rails.map((rail) => {
          const first = byId.get(rail.first)
          const last = byId.get(rail.last)
          const yFirst = first === undefined ? undefined : ys.get(first.rowId)
          const yLast = last === undefined ? undefined : ys.get(last.rowId)
          if (yFirst === undefined || yLast === undefined) return null
          return (
            <path
              key={rail.id}
              className={cx(styles['edge'], styles['sideRail'], focus !== undefined && focus !== rail.lane && styles['dim'])}
              d={railPath({ lane: rail.lane, slot: rail.slot, yFirst, yLast, forkFromNode: rail.forkFromNode, mergeIntoNode: rail.mergeIntoNode })}
              data-kind="rail"
              data-lane={rail.lane}
              data-slot={rail.slot}
              data-nodes={rail.nodes.join(' ')}
            />
          )
        })}
        {graph.edges.map((edge) => {
          const a = byId.get(edge.from)
          const b = byId.get(edge.to)
          const pa = a === undefined ? undefined : pos(a)
          const pb = b === undefined ? undefined : pos(b)
          if (pa === undefined || pb === undefined) return null
          const className = cx(
            styles['edge'],
            edge.kind === 'retry' && styles['e-retry'],
            edge.tone === 'now' && styles['toNow'],
            edge.tone === 'next' && styles['toNext'],
            edgeDim(edge) && styles['dim'],
            arriving.has(edge.to) && styles['arriveEdge'],
          )
          return <path key={edge.id} className={className} d={edgePath(edge.kind, pa, pb)} {...(arriving.has(edge.to) ? { pathLength: 1 } : {})} data-kind={edge.kind} data-from={edge.from} data-to={edge.to} />
        })}
      </g>
      {graph.nodes.map((node) => {
        const p = pos(node)
        if (p === undefined) return null
        const label = nodeLabel(node)
        const score = scoreWord(node)
        const select = (): void => { onSelect(node.id) }
        return (
          <g
            key={node.id}
            className={cx(styles['node'], selected === node.id && styles['isSel'], dimmed(node.id) && styles['dim'], arriving.has(node.id) && styles['arrive'])}
            data-arriving={arriving.has(node.id) ? '' : undefined}
            transform={`translate(${String(p.x)} ${String(p.y)})`}
            tabIndex={0}
            role="button"
            aria-label={`${label}, ${LANE_NAMES[node.lane]} lane`}
            aria-pressed={selected === node.id}
            data-testid="paper-node"
            data-node={node.id}
            data-row={node.rowId}
            data-lane={node.lane}
            data-kind={node.kind}
            data-state={node.state}
            data-count={node.acts.length}
            onClick={select}
            onKeyDown={(event) => { onKey(event, select) }}
            onMouseEnter={() => { onHover(node.rowId) }}
            onMouseLeave={() => { onHover(undefined) }}
          >
            <title>{`${label}, ${LANE_NAMES[node.lane]} lane`}</title>
            <circle className={styles['hit']} r={13} />
            <circle className={styles['sel']} r={overview ? 11 : 14} />
            <g style={overview ? { transform: `scale(${String(OVERVIEW_SCALE)})` } : undefined} className={styles['scaled']}>
              <Mark kind={node.kind} state={node.state} count={node.acts.length} {...(node.last === undefined ? {} : { score: node.last })} />
            </g>
            {score !== undefined && node.acts.length > 1 && <text className={styles['scoreWord']} x={14} y={0}>{score}</text>}
          </g>
        )
      })}
    </svg>
  )
}

export function Legend({ graph }: { readonly graph: LaneGraph }) {
  const kinds = new Set(graph.nodes.map((n) => n.kind))
  const states = new Set(graph.nodes.map((n) => n.state))
  const grouped = graph.nodes.some((n) => n.acts.length > 1)
  const entry = (key: string, text: string, draw: ReactNode) => (
    <span key={key} className="inline-flex items-center gap-1.5" data-legend={key}>
      <svg className="flex-none overflow-visible" viewBox="-11 -10 22 20" width={22} height={20} aria-hidden>{draw}</svg>
      {text}
    </span>
  )
  const items: ReactNode[] = []
  if (kinds.has('start')) items.push(entry('start', 'Your input', <Mark kind="start" state="done" />))
  if (kinds.has('artifact')) items.push(entry('artifact', 'Candidate or refined artifact', <Mark kind="artifact" state="done" />))
  if (kinds.has('verdict')) items.push(entry('verdict', 'Critic verdict, with its score', <Mark kind="verdict" state="done" score={3} />))
  if (kinds.has('wait')) items.push(entry('wait', 'Waiting for you', <Mark kind="wait" state="now" />))
  if (kinds.has('error')) items.push(entry('error', 'Invalid artifact', <Mark kind="error" state="done" />))
  if (states.has('now')) items.push(entry('now', 'Running', <Mark kind="artifact" state="now" />))
  if (states.has('next')) items.push(entry('next', 'Not reached yet', <Mark kind="artifact" state="next" />))
  if (states.has('stopped')) items.push(entry('stopped', 'Stopped', <Mark kind="artifact" state="stopped" />))
  if (grouped) items.push(entry('count', 'Collapsed row: steps inside, best and last score', <Mark kind="verdict" state="done" count={3} />))
  if (graph.edges.some((e) => e.kind === 'retry')) items.push(entry('retry', 'Sent back', <path className={cx(styles['edge'], styles['e-retry'])} d="M-9 -7C-9 0 9 -2 9 7" />))
  if (graph.rails.length > 0) items.push(entry('rails', 'Extra round or parallel attempt', <><path className={styles['railBg']} d="M-5 -9V9" /><path className={styles['edge']} d="M-5 -9C-5 -5 5 -5 5 -1V1C5 5 -5 5 -5 9" /></>))
  if (states.has('next')) items.push(entry('ahead', 'Path ahead', <path className={cx(styles['edge'], styles['toNext'])} d="M-9 0H9" />))
  return <div className="mt-3 flex flex-wrap gap-x-[18px] gap-y-1.5 text-xs/[18px] text-muted-foreground" role="group" aria-label="Legend" data-testid="paper-legend">{items}</div>
}

function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return <p className="m-0 mb-1"><span className="mr-1.5 text-muted-foreground">{label}</span>{children}</p>
}

const when = (iso: string): string => new Date(iso).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'medium' })

export interface PaneProps {
  readonly node: LaneNode
  readonly runId: string
  readonly runSession: string
  readonly now: number
  readonly onClose: () => void
  readonly onExpand: (rowId: string) => void
  readonly onDecide: (rowId: string) => void
}

export function NodePane({ node, runId, runSession, now, onClose, onExpand, onDecide }: PaneProps) {
  const { sessionHref, ui } = useHost()
  const d = detailOf(node)
  const duration = d.durationMs ?? (d.running && d.startedAt !== undefined ? Math.max(0, now - Date.parse(d.startedAt)) : undefined)
  const summary = d.count > 1
  return (
    <aside className={cx(POPUP, 'sticky bottom-4 z-[6] mt-4 py-3 pr-3.5 pl-4')} aria-live="polite" data-testid="paper-node-pane" data-node={node.id}>
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-sm/[22px] font-medium text-foreground [overflow-wrap:anywhere]">{d.title}</b>
        <span className={cx('text-xs/[18px]', node.state === 'now' ? 'text-(--business)' : 'text-muted-foreground')}>{`${d.lane} lane, ${d.state}`}</span>
        <ui.IconButton className="ml-auto" icon={X} label="Close the detail" size="sm" onClick={onClose} />
      </div>
      <div className="mt-1 max-h-[38vh] overflow-auto text-[13px]/5 text-muted-foreground">
        {summary && (
          <>
            <Row label="Steps">{`${String(d.count)} in this row`}</Row>
            {d.best !== undefined && d.last !== undefined && <Row label="Scores">{`Best ${String(d.best)}, last ${String(d.last)}`}</Row>}
            <ul className="m-0 mt-0.5 flex list-none flex-wrap gap-x-3.5 gap-y-0.5 p-0">{d.steps.map((step, i) => <li key={`${step}-${String(i)}`}>{step}</li>)}</ul>
          </>
        )}
        {d.result !== undefined && <Row label="Result">{d.result}</Row>}
        {d.note !== undefined && <p className="m-0 mb-1">{d.note}</p>}
        {d.error !== undefined && <p className="m-0 mb-1 text-destructive">{d.error}</p>}
        {d.startedAt !== undefined && <Row label="Started">{when(d.startedAt)}</Row>}
        {duration !== undefined && <Row label={d.running ? 'Running for' : 'Took'}>{formatDuration(duration)}</Row>}
        {d.files.length > 0 && (
          <>
            <Row label="Wrote">{''}</Row>
            <ul className="m-0 mt-0.5 flex list-none flex-wrap gap-x-3.5 gap-y-0.5 p-0">
              {d.files.map((file) => <li key={file}><a className={cx(LINK, 'font-mono text-xs [overflow-wrap:anywhere]')} href={fileHref(runId, file)} target="_blank" rel="noreferrer">{file}</a></li>)}
            </ul>
          </>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px]">
        {d.session !== undefined && <a className={LINK} href={sessionHref(d.session)} data-testid="paper-node-session">Open its session</a>}
        {d.session !== undefined && <a className={LINK} href={sessionHref(runSession)} data-testid="paper-node-chat">Show in its chat</a>}
        {d.gates > 0 && <ui.Button onClick={() => { onDecide(node.rowId) }}>Go to the decision</ui.Button>}
        {summary && <ui.Button onClick={() => { onExpand(node.rowId) }}>Expand the row to pick one step</ui.Button>}
        {!summary && d.session === undefined && d.gates === 0 && node.state === 'next' && <span className="text-xs text-muted-foreground">No session yet.</span>}
      </div>
    </aside>
  )
}
