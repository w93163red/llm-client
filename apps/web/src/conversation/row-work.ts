import { useMemo, useRef } from 'react'
import { shallowEqual } from '../lib/shallow-equal.ts'
import type { ChildLink } from '../components/ToolRow.tsx'
import type { SubagentEntry } from './agent-work.ts'
import type { ProcessBlock, Segment } from './work.ts'

export interface RowWork {
  readonly subagents: ReadonlyMap<string, SubagentEntry>
  readonly waiting: ReadonlySet<string | null>
  readonly children: ReadonlyMap<string, ChildLink>
}

export type RowWorks = ReadonlyMap<string, RowWork>

export interface RowWorkSources {
  readonly subagents: readonly SubagentEntry[]
  readonly waiting: ReadonlySet<string | null>
  readonly childOf: ((toolCallId: string) => ChildLink | undefined) | undefined
}

export const NO_ROW_WORK: RowWork = { subagents: new Map(), waiting: new Set(), children: new Map() }

function sameEntries<T extends object>(a: ReadonlyMap<string, T>, b: ReadonlyMap<string, T>): boolean {
  return a.size === b.size && [...a].every(([id, value]) => { const other = b.get(id); return other !== undefined && shallowEqual(value, other) })
}

function sameWork(a: RowWork, b: RowWork): boolean {
  return sameEntries(a.subagents, b.subagents) && sameEntries(a.children, b.children) && a.waiting.size === b.waiting.size && [...a.waiting].every((id) => b.waiting.has(id))
}

function toolIds(steps: readonly ProcessBlock[]): string[] {
  return steps.flatMap((step) => (step.type === 'tool' ? [step.toolCallId] : step.type === 'subagent' ? [step.task.toolCallId] : []))
}

function workOf(steps: readonly ProcessBlock[], sources: RowWorkSources, entries: ReadonlyMap<string, SubagentEntry>): RowWork {
  const subagents = new Map<string, SubagentEntry>()
  const waiting = new Set<string | null>()
  const children = new Map<string, ChildLink>()
  for (const id of toolIds(steps)) {
    const entry = entries.get(id)
    if (entry !== undefined) subagents.set(id, entry)
    if (sources.waiting.has(id)) waiting.add(id)
    const child = sources.childOf?.(id)
    if (child !== undefined) children.set(id, child)
  }
  return { subagents, waiting, children }
}

export function rowWorksOf(previous: RowWorks, segments: readonly Segment[], sources: RowWorkSources): RowWorks {
  const entries = new Map(sources.subagents.map((entry) => [entry.id, entry]))
  const next = new Map<string, RowWork>()
  for (const segment of segments) {
    if (segment.kind !== 'work') continue
    const fresh = workOf(segment.group.steps, sources, entries)
    const before = previous.get(segment.group.key)
    next.set(segment.group.key, before !== undefined && sameWork(before, fresh) ? before : fresh)
  }
  return next
}

export function useRowWorks(segments: readonly Segment[], sources: RowWorkSources): RowWorks {
  const previous = useRef<RowWorks>(new Map())
  const { subagents, waiting, childOf } = sources
  return useMemo(() => {
    previous.current = rowWorksOf(previous.current, segments, { subagents, waiting, childOf })
    return previous.current
  }, [segments, subagents, waiting, childOf])
}
