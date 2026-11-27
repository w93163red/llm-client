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
import styles from './lanes.module.css'

export function LaneHeads({ heads, focus, onFocus }: { readonly heads: readonly LaneHead[]; readonly focus: LaneId | undefined; readonly onFocus: (lane: LaneId) => void }) {
  const { ui } = useHost()
  return (
    <div className={styles['heads']} role="group" aria-label="Lanes, one per role that acts" style={{ width: lanesWidth() }}>
      {heads.map((head) => {
        const running = head.status === 'Running'
        const who = head.role === undefined ? '' : head.agent === undefined ? head.role : `${head.role}, ${agentName(head.agent)}`
        return (
          <button
            key={head.lane}
            type="button"
            className={cx(styles['head'], running && styles['headRunning'], focus === head.lane && styles['headOn'], focus !== undefined && focus !== head.lane && styles['headFaded'])}
            style={{ width: LANE_W }}
            aria-pressed={focus === head.lane}
            title={`${head.name}${who === '' ? '' : `: ${who}`}. Click to focus this lane.`}
            data-testid="paper-lane-head"
            data-lane={head.lane}
            data-status={head.status}
            onClick={() => { onFocus(head.lane) }}
          >
            <span className={styles['headName']}>{head.name}</span>
            <span className={styles['headWho']}>
              {head.lane === 'you' ? <User aria-hidden /> : head.agent !== undefined && <ui.AgentTile agent={head.agent} size="sm" />}
              {running && <LoaderCircle className={styles['spin']} aria-hidden />}
            </span>
            <span className={styles['headStatus']}>{head.status}</span>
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
    <svg className={styles['canvas']} width={lanesWidth()} height={height} aria-hidden={false} role="group" aria-label="Task lanes" data-testid="paper-lanes">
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
              data-fork-from-node={String(rail.forkFromNode)}
              data-merge-into-node={String(rail.mergeIntoNode)}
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
            styles[`e-${edge.kind}`],
            edge.tone === 'now' && edge.kind !== 'rail' && styles['toNow'],
            edge.tone === 'next' && edge.kind !== 'rail' && styles['toNext'],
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
            data-slot={node.slot}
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
    <span key={key} data-legend={key}>
      <svg viewBox="-11 -10 22 20" width={22} height={20} aria-hidden>{draw}</svg>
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
  return <div className={styles['legend']} role="group" aria-label="Legend" data-testid="paper-legend">{items}</div>
}

function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return <p className={styles['paneRow']}><span className={styles['paneKey']}>{label}</span>{children}</p>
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
  const { sessionHref } = useHost()
  const d = detailOf(node)
  const duration = d.durationMs ?? (d.running && d.startedAt !== undefined ? Math.max(0, now - Date.parse(d.startedAt)) : undefined)
  const summary = d.count > 1
  return (
    <aside className={styles['pane']} aria-live="polite" data-testid="paper-node-pane" data-node={node.id}>
      <div className={styles['paneHead']}>
        <b>{d.title}</b>
        <span className={cx(styles['paneState'], node.state === 'now' && styles['paneNow'])}>{`${d.lane} lane, ${d.state}`}</span>
        <button type="button" className={styles['paneX']} aria-label="Close the detail" onClick={onClose}><X /></button>
      </div>
      <div className={styles['paneBody']}>
        {summary && (
          <>
            <Row label="Steps">{`${String(d.count)} in this row`}</Row>
            {d.best !== undefined && d.last !== undefined && <Row label="Scores">{`Best ${String(d.best)}, last ${String(d.last)}`}</Row>}
            <ul className={styles['paneSteps']}>{d.steps.map((step, i) => <li key={`${step}-${String(i)}`}>{step}</li>)}</ul>
          </>
        )}
        {d.result !== undefined && <Row label="Result">{d.result}</Row>}
        {d.note !== undefined && <p className={styles['paneNote']}>{d.note}</p>}
        {d.error !== undefined && <p className={styles['paneError']}>{d.error}</p>}
        {d.startedAt !== undefined && <Row label="Started">{when(d.startedAt)}</Row>}
        {duration !== undefined && <Row label={d.running ? 'Running for' : 'Took'}>{formatDuration(duration)}</Row>}
        {d.files.length > 0 && (
          <>
            <Row label="Wrote">{''}</Row>
            <ul className={styles['paneFiles']}>
              {d.files.map((file) => <li key={file}><a href={fileHref(runId, file)} target="_blank" rel="noreferrer">{file}</a></li>)}
            </ul>
          </>
        )}
      </div>
      <div className={styles['paneActs']}>
        {d.session !== undefined && <a href={sessionHref(d.session)} data-testid="paper-node-session">Open its session</a>}
        {d.session !== undefined && <a href={sessionHref(runSession)} data-testid="paper-node-chat">Show in its chat</a>}
        {d.gates > 0 && <button type="button" className={styles['paneButton']} onClick={() => { onDecide(node.rowId) }}>Go to the decision</button>}
        {summary && <button type="button" className={styles['paneButton']} onClick={() => { onExpand(node.rowId) }}>Expand the row to pick one step</button>}
        {!summary && d.session === undefined && d.gates === 0 && node.state === 'next' && <span className={styles['paneHint']}>No session yet.</span>}
      </div>
    </aside>
  )
}
