import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, RefObject } from 'react'
import { useHost } from '@mishu/plugin-client'
import { LANE_W } from './geometry.ts'
import { Legend, LaneCanvas, LaneHeads, NodePane } from './Lanes.tsx'
import { buildLanes, LANES } from './lanes.ts'
import type { Act, LaneId } from './lanes.ts'
import type { Row } from './model.ts'
import { Tree } from './Tree.tsx'
import type { TreeProps } from './Tree.tsx'
import { cx } from './cx.ts'

const BAR = 'sticky top-0 z-4 bg-background shadow-[0_.5px_0_var(--border-l3)]'
const TOOL = 'h-[26px] px-2.5 text-xs aria-pressed:bg-muted'
const WIDE_PX = 800
const ARRIVAL_MS = 1400
const NOW_MS = 1000

export interface ProcessProps extends Pick<TreeProps, 'runId' | 'dir' | 'rows' | 'opened' | 'onToggle' | 'onAnswered'> {
  readonly runSession: string
  readonly width: number | undefined
  readonly live: boolean
  readonly onSetAll: (open: boolean) => void
}

interface Geometry {
  readonly ys: ReadonlyMap<string, number>
  readonly height: number
}

const NONE: Geometry = { ys: new Map(), height: 0 }

function sameGeometry(a: Geometry, b: Geometry): boolean {
  if (a.height !== b.height || a.ys.size !== b.ys.size) return false
  for (const [id, y] of a.ys) if (b.ys.get(id) !== y) return false
  return true
}

function useGeometry(tree: RefObject<HTMLElement | null>, lanes: RefObject<HTMLElement | null>, active: boolean): Geometry {
  const [geometry, setGeometry] = useState<Geometry>(NONE)
  const measure = useCallback(() => {
    const treeEl = tree.current
    const lanesEl = lanes.current
    if (treeEl === null || lanesEl === null) return
    const top = lanesEl.getBoundingClientRect().top
    const ys = new Map<string, number>()
    for (const dot of treeEl.querySelectorAll<HTMLElement>('[data-dot]')) {
      const box = dot.getBoundingClientRect()
      ys.set(dot.dataset['dot'] ?? '', Math.round((box.top + box.height / 2 - top) * 2) / 2)
    }
    const next = { ys, height: Math.ceil(lanesEl.getBoundingClientRect().height) }
    setGeometry((previous) => (sameGeometry(previous, next) ? previous : next))
  }, [tree, lanes])
  useLayoutEffect(() => {
    if (active) measure()
  })
  useEffect(() => {
    const treeEl = tree.current
    if (!active || treeEl === null) return undefined
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    observer?.observe(treeEl)
    window.addEventListener('resize', measure)
    if ('fonts' in document) void document.fonts.ready.then(measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [tree, measure, active])
  return geometry
}

function useArrivals(acts: readonly Act[], graphNodes: ReturnType<typeof buildLanes>['nodes']): ReadonlySet<string> {
  const known = useRef<Map<string, string> | undefined>(undefined)
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    const previous = known.current
    known.current = new Map(acts.map((act) => [act.id, act.state]))
    if (previous === undefined) return undefined
    const landed = new Set(acts.filter((act) => act.state !== 'next' && previous.get(act.id) !== act.state).map((act) => act.id))
    if (landed.size === 0) return undefined
    setFresh(new Set(graphNodes.filter((node) => node.acts.some((act) => landed.has(act.id))).map((node) => node.id)))
    const timer = setTimeout(() => { setFresh(new Set()) }, ARRIVAL_MS)
    return () => { clearTimeout(timer) }
  }, [acts, graphNodes])
  return fresh
}

function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!running) return undefined
    const timer = setInterval(() => { setNow(Date.now()) }, NOW_MS)
    return () => { clearInterval(timer) }
  }, [running])
  return now
}

const withKids = (rows: readonly Row[]): Row[] => rows.flatMap((row) => (row.children.length > 0 ? [row, ...withKids(row.children)] : []))

export function Process(props: ProcessProps) {
  const { ui } = useHost()
  const { rows, opened, width } = props
  const [chosen, setChosen] = useState<boolean>()
  const lanesOn = chosen ?? (width === undefined || width >= WIDE_PX)
  const [focus, setFocus] = useState<LaneId>()
  const [overview, setOverview] = useState(false)
  const [selected, setSelected] = useState<string>()
  const [hovered, setHovered] = useState<string>()
  const graph = useMemo(() => buildLanes(rows, opened), [rows, opened])
  const treeCell = useRef<HTMLDivElement>(null)
  const lanesCell = useRef<HTMLDivElement>(null)
  const geometry = useGeometry(treeCell, lanesCell, lanesOn)
  const arriving = useArrivals(graph.acts, graph.nodes)
  const node = selected === undefined ? undefined : (graph.nodes.find((n) => n.id === selected) ?? graph.nodes.find((n) => n.acts.some((a) => a.id === selected)))
  const now = useNow(props.live && node?.state === 'now')
  const focusRows = useMemo(() => (focus === undefined ? undefined : new Set(graph.nodes.filter((n) => n.lane === focus).map((n) => n.rowId))), [focus, graph.nodes])
  const expandable = useMemo(() => withKids(rows), [rows])
  const allOpen = expandable.every((row) => opened[row.id] ?? row.open)
  const showLanes = lanesOn
  const decide = (rowId: string): void => {
    document.querySelector(`[data-row-id="${CSS.escape(rowId)}"] [data-testid="paper-decision"]`)?.scrollIntoView({ block: 'center' })
  }
  return (
    <section className="mt-5 [--tree-min:420px]" data-testid="paper-process" data-lanes={String(showLanes)} data-overview={String(overview)}>
      <div className={cx('grid', showLanes ? 'grid-cols-[minmax(var(--tree-min),1fr)_auto]' : 'grid-cols-[minmax(0,1fr)]')} data-lanes={String(showLanes)} style={{ '--lane-w': `${String(LANE_W)}px`, '--lane-n': LANES.length } as CSSProperties}>
        <div className={cx(BAR, 'flex min-h-[62px] flex-wrap items-center gap-x-2 gap-y-1 pr-2 text-xs/[18px] text-muted-foreground')}>
          <span className="min-w-0 flex-[1_1_200px]">Table 1 of the paper, nested. Lanes show who acted.</span>
          <span className="flex flex-wrap items-center gap-1.5">
            <ui.Button className={TOOL} aria-pressed={showLanes} data-testid="paper-lanes-toggle" onClick={() => { setChosen(!showLanes) }}>{showLanes ? 'Hide lanes' : 'Show lanes'}</ui.Button>
            {showLanes && <ui.Button className={TOOL} disabled={focus === undefined} data-testid="paper-all-lanes" onClick={() => { setFocus(undefined) }}>All lanes</ui.Button>}
            {showLanes && <ui.Button className={TOOL} aria-pressed={overview} data-testid="paper-overview" onClick={() => { setOverview(!overview) }}>Overview</ui.Button>}
            <ui.Button className={TOOL} data-testid="paper-expand-all" onClick={() => { props.onSetAll(!allOpen) }}>{allOpen ? 'Close all rows' : 'Open all rows'}</ui.Button>
          </span>
        </div>
        {showLanes && (
          <div className={BAR}>
            <LaneHeads heads={graph.heads} focus={focus} onFocus={(lane) => { setFocus(focus === lane ? undefined : lane) }} />
          </div>
        )}
        <div className="col-start-1 min-w-0" ref={treeCell}>
          <Tree
            runId={props.runId}
            dir={props.dir}
            rows={rows}
            opened={opened}
            onToggle={props.onToggle}
            onAnswered={props.onAnswered}
            selectedRow={node?.rowId}
            hoveredRow={hovered}
            focusRows={showLanes ? focusRows : undefined}
            overview={showLanes && overview}
            onHover={setHovered}
          />
        </div>
        {showLanes && (
          <div className="relative col-start-2" ref={lanesCell}>
            <LaneCanvas
              graph={graph}
              ys={geometry.ys}
              height={geometry.height}
              focus={focus}
              selected={node?.id}
              hovered={hovered}
              arriving={arriving}
              overview={overview}
              onSelect={(id) => { setSelected(selected === id ? undefined : id) }}
              onHover={setHovered}
            />
          </div>
        )}
      </div>
      {showLanes && <Legend graph={graph} />}
      {showLanes && node !== undefined && (
        <NodePane
          node={node}
          runId={props.runId}
          runSession={props.runSession}
          now={now}
          onClose={() => { setSelected(undefined) }}
          onExpand={(rowId) => { props.onToggle(rowId, true) }}
          onDecide={decide}
        />
      )}
    </section>
  )
}
