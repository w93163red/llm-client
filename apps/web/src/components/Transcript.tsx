import { ArrowDown } from 'lucide-react'
import { Fragment, useEffect, useRef } from 'react'
import type { AgentId } from '@mishu/protocol'
import { backgroundShells, isRunning } from '../conversation/derive.ts'
import type { ConversationState } from '../conversation/reducer.ts'
import { withReviews } from '../conversation/reviews.ts'
import type { TimelineBlock } from '../conversation/reviews.ts'
import type { ReviewLogEntry } from '../api/skill-review.ts'
import { formatClock } from '../lib/format.ts'
import { cx } from '../lib/cx.ts'
import { useFollowTail } from '../lib/useFollowTail.ts'
import { useMathCopy } from '../math/copy.ts'
import { useMathFences } from '../math/fences.ts'
import { linkOf, mathOf, toolCopyText } from '../menu/targets.ts'
import { useRovingAnchors } from '../menu/useRovingAnchors.ts'
import { useSurfaceMenus } from '../state/session-menus.tsx'
import { ImageStrip } from './ImageStrip.tsx'
import { Markdown } from './Markdown.tsx'
import { MathText } from './MathText.tsx'
import { PlanRow } from './PlanRow.tsx'
import { ReasoningRow } from './ReasoningRow.tsx'
import { ReviewMarker, ReviewRow } from './ReviewRow.tsx'
import { ToolRow } from './ToolRow.tsx'
import { UserAttachments } from './UserAttachments.tsx'
import type { ChildLink } from './ToolRow.tsx'
import { WorkingRow } from './WorkingRow.tsx'
import styles from './Transcript.module.css'

type ProcessBlock = Exclude<TimelineBlock, { type: 'user' | 'assistant' | 'error' | 'review' | 'branch' }>

type Segment =
  | { kind: 'block'; block: Exclude<TimelineBlock, ProcessBlock> }
  | { kind: 'process'; blocks: ProcessBlock[] }

export function segmentBlocks(blocks: readonly TimelineBlock[]): Segment[] {
  const segments: Segment[] = []
  for (const block of blocks) {
    if (block.type === 'user' || block.type === 'assistant' || block.type === 'error' || block.type === 'review' || block.type === 'branch') {
      segments.push({ kind: 'block', block })
      continue
    }
    const last = segments.at(-1)
    if (last?.kind === 'process') last.blocks.push(block)
    else segments.push({ kind: 'process', blocks: [block] })
  }
  return segments
}

const JUMPED = styles['jumped'] ?? ''

export interface TranscriptProps {
  state: ConversationState
  agent: AgentId
  now: number
  childOf?: ((toolCallId: string) => ChildLink | undefined) | undefined
  reviews?: readonly ReviewLogEntry[] | undefined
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

export function Transcript({ state, agent, now, childOf, reviews = NO_REVIEWS, onOpenShells, onPickModel, sessionId, jump, sends }: TranscriptProps) {
  useMathCopy()
  useMathFences()
  const scroller = useRef<HTMLDivElement>(null)
  const { onMessage } = useSurfaceMenus()
  useRovingAnchors(scroller)
  const column = useRef<HTMLDivElement>(null)
  const { following, follow, release } = useFollowTail(scroller, column)
  const lastJumpNonce = useRef(0)
  const lastSessionId = useRef(sessionId)
  const awaitingReset = useRef(false)

  useEffect(follow, [follow, sessionId, sends])

  useEffect(() => {
    if (lastSessionId.current !== sessionId) {
      lastSessionId.current = sessionId
      awaitingReset.current = true
    }
    if (!state.synced) awaitingReset.current = false
    const element = scroller.current
    if (!element || jump === undefined || lastJumpNonce.current === jump.nonce || !state.synced || awaitingReset.current) return
    lastJumpNonce.current = jump.nonce
    const target = [...element.querySelectorAll<HTMLElement>('[data-anchor]')].find((candidate) => candidate.dataset['anchor'] === jump.anchor)
    if (target === undefined) return
    release()
    target.scrollIntoView({ block: 'center' })
    target.classList.add(JUMPED)
    target.addEventListener('animationend', () => { target.classList.remove(JUMPED) }, { once: true })
  })

  const waiting = new Set(state.permissions.map((permission) => permission.toolCallId))
  const runningShells = backgroundShells(state.blocks).filter(isRunning).length
  const segments = segmentBlocks(withReviews(state.blocks, state.turnEnds, reviews))

  return (
    <div ref={scroller} className={cx(styles['scroller'], 'scroll')} data-testid="transcript">
      <div ref={column} className={styles['col']}>
        {segments.map((segment, index) => {
          if (segment.kind === 'process') {
            return (
              <div key={`p-${String(index)}`} className={styles['proc']}>
                {segment.blocks.map((block, i) => {
                  if (block.type === 'tool') {
                    return (
                      <div
                        key={block.toolCallId}
                        data-anchor={`tool:${block.toolCallId}`}
                        onContextMenu={(event) => {
                          const child = childOf?.(block.toolCallId)
                          onMessage(event, { kind: 'tool', text: toolCopyText(block), ...(child === undefined ? {} : { child }) })
                        }}
                      >
                        <ToolRow tool={block} child={childOf?.(block.toolCallId)} waitingForApproval={waiting.has(block.toolCallId)} now={now} onOpenShells={onOpenShells} />
                      </div>
                    )
                  }
                  if (block.type === 'reasoning') return <ReasoningRow key={block.messageId} text={block.text} streaming={block.streaming} />
                  return <PlanRow key={`plan-${String(i)}`} plan={block} />
                })}
              </div>
            )
          }
          const { block } = segment
          if (block.type === 'review') return <ReviewRow key={block.entry.id} entry={block.entry} />
          if (block.type === 'branch') return <div key={`branch-${block.beforeUserId}`} data-testid="branch-marker">Branched from {block.fromTitle}</div>
          if (block.type === 'user' && block.origin === 'skill-review') return <ReviewMarker key={block.id} text={block.text} />
          if (block.type === 'user') {
            return (
              <div
                key={block.id}
                className={styles['turn']}
                data-anchor={`user:${block.id}`}
                onContextMenu={(event) => { onMessage(event, { kind: 'user', text: block.text, math: mathOf(event.target), link: linkOf(event.target) }) }}
              >
                {block.images !== undefined && <ImageStrip images={block.images} />}
                {(block.text !== '' || (block.images === undefined && block.files === undefined)) && <div className={cx(styles['bubble'], 'math-scope')} data-testid="user-bubble"><MathText text={block.text} /></div>}
                {(block.files !== undefined || block.mentions !== undefined) && <UserAttachments files={block.files ?? []} mentions={block.mentions ?? []} />}
                <div className={styles['meta']}>{formatClock(block.at)}</div>
              </div>
            )
          }
          if (block.type === 'assistant') return <Markdown key={block.messageId} text={block.text} streaming={block.streaming} anchor={`assistant:${block.messageId}`} />
          return (
            <Fragment key={`error-${String(index)}`}>
              {block.notices?.map((notice) => (
                <div key={notice} className={styles['notice']} data-testid="notice-row">{notice}</div>
              ))}
              <div className={styles['error']} role="alert" data-testid="error-row">
                {block.endedTurn === true && <strong>Turn failed. </strong>}
                {block.message}
                {block.pickModel === true && (
                  <div className={styles['errorAction']}>
                    <span>This request is over your per-minute token limit for the model.</span>
                    {onPickModel !== undefined && (
                      <button type="button" className={styles['errorButton']} data-testid="error-pick-model" onClick={onPickModel}>
                        Choose another model
                      </button>
                    )}
                  </div>
                )}
              </div>
            </Fragment>
          )
        })}
        {state.run.state === 'running' && state.permissions.length === 0 && (
          <WorkingRow agent={agent} since={state.run.since} now={now} shellsInBackground={runningShells} onOpenShells={onOpenShells} />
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
