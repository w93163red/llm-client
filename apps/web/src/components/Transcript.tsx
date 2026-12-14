import { ArrowDown } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { AgentId } from '@mishu/protocol'
import { backgroundShells, isRunning } from '../conversation/derive.ts'
import { deriveAgentWork } from '../conversation/agent-work.ts'
import type { SubagentEntry } from '../conversation/agent-work.ts'
import type { ConversationView } from '../conversation/items.ts'
import { NO_ROW_WORK, useRowWorks } from '../conversation/row-work.ts'
import { withReviews } from '../conversation/reviews.ts'
import { LOAD_STEP, segmentIndexOf, windowStart } from '../conversation/window.ts'
import { groupHolding, segmentItems } from '../conversation/work.ts'
import type { Segment } from '../conversation/work.ts'
import type { ReviewLogEntry } from '../api/skill-review.ts'
import { cx } from '../lib/cx.ts'
import { AT_END, consumeJump, jumpConsumed, peekPlace, rememberPlace } from '../lib/scroll-place.ts'
import { useFollowTail } from '../lib/useFollowTail.ts'
import { useStable } from '../lib/useStable.ts'
import { SCROLL_ROOT_PROPS } from '../lib/useNearViewport.ts'
import { useMathCopy } from '../math/copy.ts'
import { useMathFences } from '../math/fences.ts'
import { useRovingAnchors } from '../menu/useRovingAnchors.ts'
import { firstUserAfterBranch, retryPoint } from '../sessions/branches.ts'
import { DisclosureScope, peekOpen, setOpen, useStoreVersion } from '../state/disclosure.tsx'
import { useMessageActions } from '../state/message-actions.tsx'
import { useSurfaceMenus } from '../state/session-menus.tsx'
import type { ChildLink } from './ToolRow.tsx'
import { workKey } from './WorkGroupRow.tsx'
import { WorkingRow } from './WorkingRow.tsx'
import { TranscriptRow, segmentKey } from './TranscriptRow.tsx'
import type { RowEnv } from './TranscriptRow.tsx'
import { Button } from './ui/button.tsx'


export type TranscriptState = Pick<ConversationView, 'items' | 'turnEnds' | 'run' | 'permissions' | 'synced'>

export interface TranscriptProps {
  state: TranscriptState
  agent: AgentId
  childOf?: ((toolCallId: string) => ChildLink | undefined) | undefined
  reviews?: readonly ReviewLogEntry[] | undefined
  subagents?: readonly SubagentEntry[] | undefined
  onOpenSubagent: (id: string) => void
  onOpenShells: () => void
  onPickModel?: (() => void) | undefined
  sessionId?: string | undefined
  jump?: TranscriptJump | undefined
  sends?: number | undefined
}

export interface TranscriptJump {
  readonly anchor: string
  readonly nonce: number
}

const NO_REVIEWS: readonly ReviewLogEntry[] = []

export function Transcript(props: TranscriptProps) {
  return (
    <DisclosureScope value={props.sessionId ?? null}>
      <TranscriptBody key={props.sessionId ?? ''} {...props} />
    </DisclosureScope>
  )
}

function TranscriptBody({ state, agent, childOf, reviews = NO_REVIEWS, subagents: given, onOpenSubagent, onOpenShells, onPickModel, sessionId, jump, sends }: TranscriptProps) {
  useMathCopy()
  useMathFences()
  const scroller = useRef<HTMLDivElement>(null)
  const { onMessage } = useSurfaceMenus()
  const actions = useMessageActions()
  useRovingAnchors(scroller)
  const column = useRef<HTMLDivElement>(null)
  const { following, follow, release, land, place } = useFollowTail(scroller, column)
  const landed = useRef(false)
  const [revealed, setRevealed] = useState(false)
  const seenSends = useRef(sends)
  useStoreVersion()

  const { items, turnEnds } = state
  const subagents = useMemo(() => given ?? deriveAgentWork({ items, turnEnds }).subagents, [given, items, turnEnds])
  const waitingKey = state.permissions.map((permission) => permission.toolCallId).join('|')
  const waiting = useMemo(() => new Set(state.permissions.map((permission) => permission.toolCallId)), [waitingKey])
  const runningShells = useMemo(() => backgroundShells(items).filter(isRunning).length, [items])
  const segments = useMemo(() => segmentItems(withReviews(items, turnEnds, reviews)), [items, turnEnds, reviews])

  const rowWorks = useRowWorks(segments, { subagents, waiting, childOf })

  const mountedFrom = useRef<string | null | undefined>(undefined)
  const [earlier, setEarlier] = useState<string | null>(null)
  if (state.synced && mountedFrom.current === undefined) {
    const remembered = sessionId === undefined ? undefined : peekPlace(sessionId)
    const wanted = [...(remembered?.kind === 'anchor' ? [remembered.anchor] : []), ...(jump !== undefined && (sessionId === undefined || !jumpConsumed(sessionId, jump.nonce)) ? [jump.anchor] : [])]
    const first = windowStart(segments, wanted)
    mountedFrom.current = first === 0 ? null : segmentKey(segments[first] as Segment, first)
  }
  const from = earlier ?? mountedFrom.current
  const start = from === undefined ? windowStart(segments, []) : from === null ? 0 : Math.max(0, segments.findIndex((segment, index) => segmentKey(segment, index) === from))
  const keptBottom = useRef<number | null>(null)
  const showEarlier = useStable(() => {
    const element = scroller.current
    if (element === null || start === 0) return
    keptBottom.current = element.scrollHeight - element.scrollTop
    const next = Math.max(0, start - LOAD_STEP)
    setEarlier(segmentKey(segments[next] as Segment, next))
  })
  useLayoutEffect(() => {
    const element = scroller.current
    if (element === null || keptBottom.current === null) return
    element.scrollTop = element.scrollHeight - keptBottom.current
    keptBottom.current = null
  }, [start])
  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = sentinel.current
    if (node === null || !revealed || typeof IntersectionObserver === 'undefined') return undefined
    const observer = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) showEarlier() }, { root: scroller.current, rootMargin: '600px 0px 0px 0px' })
    observer.observe(node)
    return () => { observer.disconnect() }
  }, [start, revealed, showEarlier])

  useLayoutEffect(() => {
    if (!state.synced || landed.current) return
    landed.current = true
    land(sessionId === undefined ? AT_END : (peekPlace(sessionId) ?? AT_END))
    setRevealed(true)
  }, [state.synced, land, sessionId])

  useLayoutEffect(() => {
    if (sends === seenSends.current) return
    seenSends.current = sends
    follow()
  }, [sends, follow])

  useLayoutEffect(() => {
    const element = scroller.current
    if (element === null || sessionId === undefined) return undefined
    let frame = 0
    const save = () => {
      frame = 0
      const here = place()
      if (landed.current && here !== null) rememberPlace(sessionId, here)
    }
    const schedule = () => { frame ||= requestAnimationFrame(save) }
    element.addEventListener('scroll', schedule, { passive: true })
    return () => {
      element.removeEventListener('scroll', schedule)
      cancelAnimationFrame(frame)
      save()
    }
  }, [place, sessionId])

  useLayoutEffect(() => {
    const element = scroller.current
    if (!element || jump === undefined || !state.synced || (sessionId !== undefined && jumpConsumed(sessionId, jump.nonce))) return
    const target = [...element.querySelectorAll<HTMLElement>('[data-anchor]')].find((candidate) => candidate.dataset['anchor'] === jump.anchor)
    if (target === undefined) {
      const at = segmentIndexOf(segments, jump.anchor)
      if (at >= 0 && at < start) {
        setEarlier(segmentKey(segments[Math.max(0, at - 5)] as Segment, Math.max(0, at - 5)))
        return
      }
      const holder = groupHolding(segments, jump.anchor)
      if (holder !== null && sessionId !== undefined && peekOpen(sessionId, workKey(holder)) !== true) {
        setOpen(sessionId, workKey(holder), true)
        return
      }
      if (sessionId !== undefined) consumeJump(sessionId, jump.nonce)
      return
    }
    if (sessionId !== undefined) consumeJump(sessionId, jump.nonce)
    release()
    target.scrollIntoView({ block: 'center' })
    target.dataset['jumped'] = ''
    target.addEventListener('animationend', () => {
      delete target.dataset['jumped']
    }, { once: true })
  })

  const replacementId = firstUserAfterBranch(items)
  const point = retryPoint(items)
  const lastReply = items.findLastIndex((candidate) => candidate.type === 'assistant')
  const lastReplyItem = lastReply > items.findLastIndex((candidate) => candidate.type === 'user') ? items[lastReply] : undefined
  const lastReplyId = lastReplyItem?.type === 'assistant' ? lastReplyItem.messageId : undefined
  const onMessageStable = useStable(onMessage)
  const onOpenSubagentStable = useStable(onOpenSubagent)
  const onOpenShellsStable = useStable(onOpenShells)
  const onPickModelStable = useStable(() => onPickModel?.())
  const env: RowEnv = {
    sessionId,
    live: state.run.state === 'running',
    idle: state.run.state === 'idle',
    actions,
    replacementId,
    point,
    lastReplyId,
    onMessage: onMessageStable,
    onOpenSubagent: onOpenSubagentStable,
    onOpenShells: onOpenShellsStable,
    onPickModel: onPickModel === undefined ? undefined : onPickModelStable,
  }

  return (
    <div ref={scroller} role="region" aria-label="Messages" className={cx('min-h-0 flex-1 overscroll-contain [contain:layout_paint]', 'scroll')} style={revealed ? undefined : { opacity: 0 }} data-testid="transcript" {...SCROLL_ROOT_PROPS}>
      <div ref={column} role="log" aria-relevant="additions" aria-busy={state.run.state === 'running'} data-slot="transcript" className="mx-auto flex w-[min(680px,calc(100%-44px))] flex-col pt-5 pb-7" onClickCapture={(event) => {
        if (event.target instanceof Element && event.target.closest('[data-disclosure-toggle][aria-expanded="false"]')) release()
      }}>
        {start > 0 && (
          <div ref={sentinel} className="flex justify-center pt-1 pb-5">
            <Button variant="outline" size="xs" className="text-muted-foreground" data-testid="load-earlier" onClick={showEarlier}>Show earlier messages</Button>
          </div>
        )}
        {segments.slice(start).map((segment, offset) => <TranscriptRow key={segmentKey(segment, start + offset)} segment={segment} env={env} work={(segment.kind === 'work' ? rowWorks.get(segment.group.key) : undefined) ?? NO_ROW_WORK} />)}
        {state.run.state === 'running' && state.permissions.length === 0 && (
          <WorkingRow agent={agent} since={state.run.since} shellsInBackground={runningShells} onOpenShells={onOpenShells} />
        )}
      </div>
      {!following && (
        <div className="sticky bottom-0 z-[1] h-0">
          <Button variant="secondary" size="icon-sm" className="absolute bottom-10 left-1/2 -translate-x-1/2 border-border bg-background text-foreground shadow-sm hover:bg-muted" aria-label="Jump to latest" data-testid="jump-to-latest" onClick={follow}>
            <ArrowDown aria-hidden="true" />
          </Button>
        </div>
      )}
    </div>
  )
}
