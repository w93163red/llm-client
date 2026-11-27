import { ArrowDown } from 'lucide-react'
import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { AgentId } from '@mishu/protocol'
import { backgroundShells, isRunning } from '../conversation/derive.ts'
import type { ConversationState } from '../conversation/reducer.ts'
import { withReviews } from '../conversation/reviews.ts'
import { groupsHolding, segmentBlocks, subagentGroup, subagentLabel, workStatus } from '../conversation/work.ts'
import type { WorkGroup, WorkStep } from '../conversation/work.ts'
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
import { WorkGroupRow } from './WorkGroupRow.tsx'
import { WorkingRow } from './WorkingRow.tsx'
import styles from './Transcript.module.css'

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
  const [toggles, setToggles] = useState<Readonly<Record<string, boolean>>>({})

  const waiting = new Set(state.permissions.map((permission) => permission.toolCallId))
  const runningShells = backgroundShells(state.blocks).filter(isRunning).length
  const segments = segmentBlocks(withReviews(state.blocks, state.turnEnds, reviews))
  const toggleKey = useCallback((key: string) => `${sessionId ?? ''}:${key}`, [sessionId])
  const isOpen = (group: WorkGroup): boolean => {
    const { waiting: held, failed } = workStatus(group, waiting, false)
    return held || (toggles[toggleKey(group.key)] ?? failed > 0)
  }
  const setOpen = (group: WorkGroup, open: boolean) => { setToggles((current) => ({ ...current, [toggleKey(group.key)]: open })) }

  useEffect(follow, [follow, sessionId, sends])

  useEffect(() => {
    if (lastSessionId.current !== sessionId) {
      lastSessionId.current = sessionId
      awaitingReset.current = true
    }
    if (!state.synced) awaitingReset.current = false
    const element = scroller.current
    if (!element || jump === undefined || lastJumpNonce.current === jump.nonce || !state.synced || awaitingReset.current) return
    const target = [...element.querySelectorAll<HTMLElement>('[data-anchor]')].find((candidate) => candidate.dataset['anchor'] === jump.anchor)
    if (target === undefined) {
      const closed = (groupsHolding(segments, jump.anchor) ?? []).filter((key) => toggles[toggleKey(key)] !== true)
      if (closed.length > 0) {
        setToggles((current) => ({ ...current, ...Object.fromEntries(closed.map((key) => [toggleKey(key), true])) }))
        return
      }
      lastJumpNonce.current = jump.nonce
      return
    }
    lastJumpNonce.current = jump.nonce
    release()
    target.scrollIntoView({ block: 'center' })
    target.classList.add(JUMPED)
    target.addEventListener('animationend', () => { target.classList.remove(JUMPED) }, { once: true })
  })

  const stepRenderer = (live: boolean) => function renderStep(step: WorkStep, i: number): ReactNode {
    if (step.type === 'tool' || step.type === 'subagent') {
      const tool = step.type === 'tool' ? step : step.task
      const row = (
        <div
          key={tool.toolCallId}
          data-anchor={`tool:${tool.toolCallId}`}
          onContextMenu={(event) => {
            const child = childOf?.(tool.toolCallId)
            onMessage(event, { kind: 'tool', text: toolCopyText(tool), ...(child === undefined ? {} : { child }) })
          }}
        >
          <ToolRow tool={tool} child={childOf?.(tool.toolCallId)} waitingForApproval={waiting.has(tool.toolCallId)} now={now} onOpenShells={onOpenShells} />
        </div>
      )
      if (step.type === 'tool') return row
      const nested = subagentGroup(step)
      return (
        <Fragment key={tool.toolCallId}>
          {row}
          {step.steps.length > 0 && (
            <div className={styles['nested']}>
              <WorkGroupRow group={nested} prefix={subagentLabel(tool)} status={workStatus(nested, waiting, live)} open={isOpen(nested)} onToggle={() => { setOpen(nested, !isOpen(nested)) }}>
                {nested.steps.map(stepRenderer(live))}
              </WorkGroupRow>
            </div>
          )}
        </Fragment>
      )
    }
    if (step.type === 'reasoning') return <ReasoningRow key={step.messageId} text={step.text} streaming={step.streaming} />
    if (step.type === 'assistant') return <Markdown key={step.messageId} text={step.text} streaming={step.streaming} anchor={`assistant:${step.messageId}`} />
    return <PlanRow key={`plan-${String(i)}`} plan={step} />
  }

  return (
    <div ref={scroller} className={cx(styles['scroller'], 'scroll')} data-testid="transcript">
      <div ref={column} className={styles['col']}>
        {segments.map((segment, index) => {
          if (segment.kind === 'work') {
            const { group } = segment
            const [only] = group.steps
            const live = index === segments.length - 1 && state.run.state === 'running'
            if (group.steps.length === 1 && only !== undefined) return <div key={group.key} className={styles['proc']}>{stepRenderer(live)(only, 0)}</div>
            return (
              <div key={group.key} className={styles['proc']}>
                <WorkGroupRow group={group} status={workStatus(group, waiting, live)} open={isOpen(group)} onToggle={() => { setOpen(group, !isOpen(group)) }}>
                  {group.steps.map(stepRenderer(live))}
                </WorkGroupRow>
              </div>
            )
          }
          const { block } = segment
          if (block.type === 'review') return <ReviewRow key={block.entry.id} entry={block.entry} />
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
