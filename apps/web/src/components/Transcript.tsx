import { ArrowDown } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { AgentId } from '@mishu/protocol'
import { backgroundShells, isRunning } from '../conversation/derive.ts'
import { deriveAgentWork } from '../conversation/agent-work.ts'
import type { SubagentEntry } from '../conversation/agent-work.ts'
import type { ConversationState } from '../conversation/reducer.ts'
import { withReviews } from '../conversation/reviews.ts'
import { groupHolding, segmentBlocks } from '../conversation/work.ts'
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
import styles from './Transcript.module.css'

const JUMPED = styles['jumped'] ?? ''


export interface TranscriptProps {
  state: ConversationState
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

  const { blocks, turnEnds } = state
  const subagents = useMemo(() => given ?? deriveAgentWork({ blocks, turnEnds }).subagents, [given, blocks, turnEnds])
  const waitingKey = state.permissions.map((permission) => permission.toolCallId).join('|')
  const waiting = useMemo(() => new Set(state.permissions.map((permission) => permission.toolCallId)), [waitingKey])
  const runningShells = useMemo(() => backgroundShells(blocks).filter(isRunning).length, [blocks])
  const segments = useMemo(() => segmentBlocks(withReviews(blocks, turnEnds, reviews)), [blocks, turnEnds, reviews])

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
    target.classList.add(JUMPED)
    target.addEventListener('animationend', () => { target.classList.remove(JUMPED) }, { once: true })
  })

  const replacementId = firstUserAfterBranch(state.blocks)
  const point = retryPoint(state.blocks)
  const lastReply = state.blocks.findLastIndex((candidate) => candidate.type === 'assistant')
  const lastReplyBlock = lastReply > state.blocks.findLastIndex((candidate) => candidate.type === 'user') ? state.blocks[lastReply] : undefined
  const lastReplyId = lastReplyBlock?.type === 'assistant' ? lastReplyBlock.messageId : undefined
  const onMessageStable = useStable(onMessage)
  const onOpenSubagentStable = useStable(onOpenSubagent)
  const onOpenShellsStable = useStable(onOpenShells)
  const onPickModelStable = useStable(() => onPickModel?.())
  const env: RowEnv = {
    sessionId,
    subagents,
    waiting,
    live: state.run.state === 'running',
    idle: state.run.state === 'idle',
    childOf,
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
    <div ref={scroller} className={cx(styles['scroller'], 'scroll')} style={revealed ? undefined : { opacity: 0 }} data-testid="transcript" {...SCROLL_ROOT_PROPS}>
      <div ref={column} className={styles['col']} onClickCapture={(event) => {
        if (event.target instanceof Element && event.target.closest('[data-disclosure-toggle][aria-expanded="false"]')) release()
      }}>
        {segments.map((segment, index) => <TranscriptRow key={segmentKey(segment, index)} segment={segment} env={env} />)}
        {state.run.state === 'running' && state.permissions.length === 0 && (
          <WorkingRow agent={agent} since={state.run.since} shellsInBackground={runningShells} onOpenShells={onOpenShells} />
        )}
      </div>
      {!following && (
        <div className={styles['latestAnchor']}>
          <button type="button" className={styles['latest']} aria-label="Jump to latest" title="Jump to latest" data-testid="jump-to-latest" onClick={follow}>
            <ArrowDown size={16} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  )
}
