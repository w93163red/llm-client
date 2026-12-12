import { ArrowDown } from 'lucide-react'
import { Fragment, Suspense, lazy, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { AgentId } from '@mishu/protocol'
import { actionLineOf } from '../a2ui/action-line.ts'
import { backgroundShells, isRunning } from '../conversation/derive.ts'
import { deriveAgentWork } from '../conversation/agent-work.ts'
import type { SubagentEntry } from '../conversation/agent-work.ts'
import type { ConversationState } from '../conversation/reducer.ts'
import { withReviews } from '../conversation/reviews.ts'
import { groupHolding, segmentBlocks, workStatus } from '../conversation/work.ts'
import type { ProcessBlock } from '../conversation/work.ts'
import type { ReviewLogEntry } from '../api/skill-review.ts'
import { formatClock } from '../lib/format.ts'
import { cx } from '../lib/cx.ts'
import { AT_END, consumeJump, jumpConsumed, peekPlace, rememberPlace } from '../lib/scroll-place.ts'
import { useFollowTail } from '../lib/useFollowTail.ts'
import { SCROLL_ROOT_PROPS } from '../lib/useNearViewport.ts'
import { useMathCopy } from '../math/copy.ts'
import { useMathFences } from '../math/fences.ts'
import { linkOf, mathOf, toolCopyText } from '../menu/targets.ts'
import { useRovingAnchors } from '../menu/useRovingAnchors.ts'
import { firstUserAfterBranch, retryPoint, versionGroups } from '../sessions/branches.ts'
import { DisclosureScope, peekOpen, setOpen, useStoreVersion } from '../state/disclosure.tsx'
import { useMessageActions } from '../state/message-actions.tsx'
import { useSurfaceMenus } from '../state/session-menus.tsx'
import { ActionLine } from './ActionLine.tsx'
import { BranchMarker } from './BranchMarker.tsx'
import { ImageStrip } from './ImageStrip.tsx'
import { ImportedMarker } from './ImportedMarker.tsx'
import { Markdown } from './Markdown.tsx'
import { MathText } from './MathText.tsx'
import { ReplyBar, UserBar } from './MessageBar.tsx'
import { PlanRow } from './PlanRow.tsx'
import { ReasoningRow } from './ReasoningRow.tsx'
import { ReviewMarker, ReviewRow } from './ReviewRow.tsx'
import { SubagentStep } from './SubagentStep.tsx'
import { ToolRow } from './ToolRow.tsx'
import { UserAttachments } from './UserAttachments.tsx'
import { UserEditor } from './UserEditor.tsx'
import type { ChildLink } from './ToolRow.tsx'
import { VersionSwitch } from './VersionSwitch.tsx'
import { WorkGroupRow, workKey } from './WorkGroupRow.tsx'
import { WorkingRow } from './WorkingRow.tsx'
import styles from './Transcript.module.css'

const JUMPED = styles['jumped'] ?? ''

const UiSurface = lazy(() => import('../a2ui/UiSurface.tsx').then((module) => ({ default: module.UiSurface })))

export interface TranscriptProps {
  state: ConversationState
  agent: AgentId
  now: number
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

function TranscriptBody({ state, agent, now, childOf, reviews = NO_REVIEWS, subagents: given, onOpenSubagent, onOpenShells, onPickModel, sessionId, jump, sends }: TranscriptProps) {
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
  const waiting = new Set(state.permissions.map((permission) => permission.toolCallId))
  const runningShells = backgroundShells(state.blocks).filter(isRunning).length
  const segments = segmentBlocks(withReviews(state.blocks, state.turnEnds, reviews))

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
  const renderStep = (step: ProcessBlock, i: number): ReactNode => {
    if (step.type === 'tool' || step.type === 'subagent') {
      const tool = step.type === 'tool' ? step : step.task
      const entry = step.type === 'subagent' ? subagents.find((candidate) => candidate.id === tool.toolCallId) : undefined
      return (
        <div
          key={tool.toolCallId}
          data-anchor={`tool:${tool.toolCallId}`}
          onContextMenu={(event) => {
            const child = childOf?.(tool.toolCallId)
            onMessage(event, { kind: 'tool', text: toolCopyText(tool), ...(child === undefined ? {} : { child }) })
          }}
        >
          {entry === undefined ? (
            <ToolRow tool={tool} child={childOf?.(tool.toolCallId)} waitingForApproval={waiting.has(tool.toolCallId)} now={now} onOpenShells={onOpenShells} />
          ) : (
            <SubagentStep subagent={entry} now={now} onOpen={onOpenSubagent} />
          )}
        </div>
      )
    }
    if (step.type === 'reasoning') return <ReasoningRow key={step.messageId} id={step.messageId} text={step.text} streaming={step.streaming} />
    return <PlanRow key={`plan-${String(i)}`} plan={step} />
  }

  return (
    <div ref={scroller} className={cx(styles['scroller'], 'scroll')} style={revealed ? undefined : { opacity: 0 }} data-testid="transcript" {...SCROLL_ROOT_PROPS}>
      <div ref={column} className={styles['col']} onClickCapture={(event) => {
        if (event.target instanceof Element && event.target.closest('[data-disclosure-toggle][aria-expanded="false"]')) release()
      }}>
        {segments.map((segment, index) => {
          if (segment.kind === 'work') {
            const { group } = segment
            const [only] = group.steps
            const live = state.run.state === 'running'
            if (group.steps.length === 1 && only !== undefined) return <div key={group.key} className={styles['proc']}>{renderStep(only, 0)}</div>
            const status = workStatus(group, waiting, live)
            return (
              <div key={group.key} className={styles['proc']}>
                <WorkGroupRow group={group} status={status}>
                  {group.steps.map(renderStep)}
                </WorkGroupRow>
              </div>
            )
          }
          const { block } = segment
          if (block.type === 'review') return <ReviewRow key={block.entry.id} entry={block.entry} />
          if (block.type === 'imported') return <ImportedMarker key={`imported-${String(index)}`} block={block} now={now} />
          if (block.type === 'branch') return <BranchMarker key={`branch-${block.beforeUserId}`} block={block} />
          if (block.type === 'user' && block.origin === 'skill-review') return <ReviewMarker key={block.id} text={block.text} />
          const action = block.type === 'user' && block.origin === 'a2ui' ? actionLineOf(block.text, block.actionSummary) : undefined
          if (block.type === 'user' && action !== undefined) return <ActionLine key={block.id} line={action} anchor={`user:${block.id}`} />
          if (block.type === 'user') {
            const editing = actions?.editing === block.id
            const versions = actions === null ? [] : versionGroups(actions.sessions, actions.session, block.id, block.id === replacementId)
            return (
              <div
                key={block.id}
                className={styles['turn']}
                data-anchor={`user:${block.id}`}
                data-bar-host=""
                onContextMenu={(event) => { onMessage(event, { kind: 'user', text: block.text, math: mathOf(event.target), link: linkOf(event.target), ...(actions === null ? {} : { user: { id: block.id, snapshot: block.snapshot === true } }) }) }}
              >
                {block.images !== undefined && <ImageStrip images={block.images} />}
                {editing && <UserEditor block={block} />}
                {!editing && (block.text !== '' || (block.images === undefined && block.files === undefined)) && <div className={cx(styles['bubble'], 'math-scope')} data-testid="user-bubble"><MathText text={block.text} /></div>}
                {(block.files !== undefined || block.mentions !== undefined) && <UserAttachments files={block.files ?? []} mentions={block.mentions ?? []} />}
                <div className={styles['meta']}>
                  {versions.map((group) => <VersionSwitch key={group.siblings.map((sibling) => sibling.id).join(',')} group={group} onOpen={actions?.open ?? (() => undefined)} />)}
                  {!editing && <UserBar block={block} />}
                  {block.replayed !== true && <span data-testid="user-time">{formatClock(block.at)}</span>}
                </div>
              </div>
            )
          }
          if (block.type === 'ui') {
            return (
              <Suspense key={`ui-${block.surfaceId}-${String(block.since)}`} fallback={<div className={styles['uiPending']} data-testid="a2ui-pending">Loading interface</div>}>
                <UiSurface block={block} sessionId={sessionId} />
              </Suspense>
            )
          }
          if (block.type === 'assistant') {
            const last = block.messageId === lastReplyId
            if (!last || actions === null) return <Markdown key={block.messageId} text={block.text} streaming={block.streaming} anchor={`assistant:${block.messageId}`} />
            return (
              <div key={block.messageId} data-bar-host="">
                <Markdown text={block.text} streaming={block.streaming} anchor={`assistant:${block.messageId}`} retry={point} />
                <div className={styles['replyFoot']}>{point !== null && state.run.state === 'idle' && <ReplyBar text={block.text} point={point} />}</div>
              </div>
            )
          }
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
