import { Fragment, Suspense, lazy, memo } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import { actionLineOf } from '../a2ui/action-line.ts'
import type { SubagentEntry } from '../conversation/agent-work.ts'
import { workStatus } from '../conversation/work.ts'
import type { ProcessBlock, Segment } from '../conversation/work.ts'
import { formatClock } from '../lib/format.ts'
import { cx } from '../lib/cx.ts'
import { linkOf, mathOf, toolCopyText } from '../menu/targets.ts'
import type { MessageTarget } from '../menu/builders.ts'
import { versionGroups } from '../sessions/branches.ts'
import type { RetryPoint } from '../sessions/branches.ts'
import type { MessageActions } from '../state/message-actions.tsx'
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
import type { ChildLink } from './ToolRow.tsx'
import { UserAttachments } from './UserAttachments.tsx'
import { UserEditor } from './UserEditor.tsx'
import { VersionSwitch } from './VersionSwitch.tsx'
import { WorkGroupRow } from './WorkGroupRow.tsx'
import styles from './Transcript.module.css'

const UiSurface = lazy(() => import('../a2ui/UiSurface.tsx').then((module) => ({ default: module.UiSurface })))

export interface RowEnv {
  readonly sessionId: string | undefined
  readonly subagents: readonly SubagentEntry[]
  readonly waiting: ReadonlySet<string | null>
  readonly live: boolean
  readonly idle: boolean
  readonly childOf: ((toolCallId: string) => ChildLink | undefined) | undefined
  readonly actions: MessageActions | null
  readonly replacementId: string | null
  readonly point: RetryPoint | null
  readonly lastReplyId: string | undefined
  readonly onMessage: (event: MouseEvent, target: MessageTarget) => void
  readonly onOpenSubagent: (id: string) => void
  readonly onOpenShells: () => void
  readonly onPickModel: (() => void) | undefined
}

export function segmentKey(segment: Segment, index: number): string {
  if (segment.kind === 'work') return segment.group.key
  const { block } = segment
  if (block.type === 'review') return block.entry.id
  if (block.type === 'imported') return `imported-${String(index)}`
  if (block.type === 'branch') return `branch-${block.beforeUserId}`
  if (block.type === 'user') return block.id
  if (block.type === 'ui') return `ui-${block.surfaceId}-${String(block.since)}`
  if (block.type === 'assistant') return block.messageId
  return `error-${String(index)}`
}

function shallowEqual(a: object | null | undefined, b: object | null | undefined): boolean {
  if (a === b) return true
  if (a == null || b == null) return false
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  const keys = Object.keys(left)
  return keys.length === Object.keys(right).length && keys.every((key) => left[key] === right[key])
}

function sameStep(a: ProcessBlock, b: ProcessBlock): boolean {
  if (a.type === 'subagent' && b.type === 'subagent') return a.task === b.task && a.steps.length === b.steps.length && a.steps.every((step, i) => step === b.steps[i] || (step.type === 'subagent' && b.steps[i]?.type === 'subagent' && sameStep(step, b.steps[i])))
  return a === b
}

function toolIds(steps: readonly ProcessBlock[]): string[] {
  return steps.flatMap((step) => (step.type === 'tool' ? [step.toolCallId] : step.type === 'subagent' ? [step.task.toolCallId] : []))
}

const ENV_USE: { readonly [K in keyof RowEnv]: 'every row' | 'work row' | 'user row' | 'reply row' | 'message row' | 'error row' } = {
  sessionId: 'every row',
  onMessage: 'every row',
  onOpenSubagent: 'every row',
  onOpenShells: 'every row',
  subagents: 'work row',
  waiting: 'work row',
  live: 'work row',
  childOf: 'work row',
  actions: 'message row',
  replacementId: 'user row',
  idle: 'reply row',
  point: 'reply row',
  lastReplyId: 'reply row',
  onPickModel: 'error row',
}
const EVERY_ROW = (Object.keys(ENV_USE) as (keyof RowEnv)[]).filter((key) => ENV_USE[key] === 'every row')

function sameChildren(prev: RowProps, next: RowProps, steps: readonly ProcessBlock[]): boolean {
  if (prev.env.childOf === next.env.childOf) return true
  return toolIds(steps).every((id) => shallowEqual(prev.env.childOf?.(id), next.env.childOf?.(id)))
}

function sameSubagents(prev: RowProps, next: RowProps, steps: readonly ProcessBlock[]): boolean {
  if (prev.env.subagents === next.env.subagents) return true
  return steps.every((step) => step.type !== 'subagent' || shallowEqual(prev.env.subagents.find((entry) => entry.id === step.task.toolCallId), next.env.subagents.find((entry) => entry.id === step.task.toolCallId)))
}

function sameWaiting(prev: RowProps, next: RowProps, steps: readonly ProcessBlock[]): boolean {
  return prev.env.waiting === next.env.waiting || toolIds(steps).every((id) => prev.env.waiting.has(id) === next.env.waiting.has(id))
}

function sameRow(prev: RowProps, next: RowProps): boolean {
  const a = prev.segment
  const b = next.segment
  const [p, n] = [prev.env, next.env]
  if (EVERY_ROW.some((key) => p[key] !== n[key])) return false
  if (a.kind === 'work') {
    if (b.kind !== 'work' || a.group.key !== b.group.key || a.group.steps.length !== b.group.steps.length) return false
    if (!a.group.steps.every((step, i) => sameStep(step, b.group.steps[i] as ProcessBlock))) return false
    return p.live === n.live && sameWaiting(prev, next, b.group.steps) && sameSubagents(prev, next, b.group.steps) && sameChildren(prev, next, b.group.steps)
  }
  if (b.kind !== 'block' || a.block !== b.block) return false
  const { block } = b
  if (block.type === 'user') return p.actions === n.actions && p.replacementId === n.replacementId
  if (block.type === 'assistant') {
    const last = block.messageId === n.lastReplyId
    if (!last && block.messageId !== p.lastReplyId) return true
    return last === (block.messageId === p.lastReplyId) && p.actions === n.actions && p.idle === n.idle && shallowEqual(p.point, n.point)
  }
  if (block.type === 'error') return p.onPickModel === n.onPickModel
  return true
}

interface RowProps {
  readonly segment: Segment
  readonly env: RowEnv
}

function Step({ step, env }: { step: ProcessBlock; env: RowEnv }): ReactNode {
  const { onMessage, childOf, waiting, subagents, onOpenSubagent, onOpenShells } = env
  if (step.type === 'tool' || step.type === 'subagent') {
    const tool = step.type === 'tool' ? step : step.task
    const entry = step.type === 'subagent' ? subagents.find((candidate) => candidate.id === tool.toolCallId) : undefined
    return (
      <div
        data-anchor={`tool:${tool.toolCallId}`}
        onContextMenu={(event) => {
          const child = childOf?.(tool.toolCallId)
          onMessage(event, { kind: 'tool', text: toolCopyText(tool), ...(child === undefined ? {} : { child }) })
        }}
      >
        {entry === undefined ? (
          <ToolRow tool={tool} child={childOf?.(tool.toolCallId)} waitingForApproval={waiting.has(tool.toolCallId)} onOpenShells={onOpenShells} />
        ) : (
          <SubagentStep subagent={entry} onOpen={onOpenSubagent} />
        )}
      </div>
    )
  }
  if (step.type === 'reasoning') return <ReasoningRow id={step.messageId} text={step.text} streaming={step.streaming} />
  return <PlanRow plan={step} />
}

function stepKey(step: ProcessBlock, position: number): string {
  if (step.type === 'subagent') return step.task.toolCallId
  if (step.type === 'tool') return step.toolCallId
  if (step.type === 'reasoning') return step.messageId
  return `plan-${String(position)}`
}

function WorkSegment({ group, env }: { group: Extract<Segment, { kind: 'work' }>['group']; env: RowEnv }) {
  const [only] = group.steps
  if (group.steps.length === 1 && only !== undefined) return <div className={styles['proc']}><Step step={only} env={env} /></div>
  return (
    <div className={styles['proc']}>
      <WorkGroupRow group={group} status={workStatus(group, env.waiting, env.live)}>
        {group.steps.map((step, i) => <Step key={stepKey(step, i)} step={step} env={env} />)}
      </WorkGroupRow>
    </div>
  )
}

function BlockSegment({ block, env }: { block: Extract<Segment, { kind: 'block' }>['block']; env: RowEnv }) {
  const { actions, sessionId, onMessage, onPickModel } = env
  if (block.type === 'review') return <ReviewRow entry={block.entry} />
  if (block.type === 'imported') return <ImportedMarker block={block} />
  if (block.type === 'branch') return <BranchMarker block={block} />
  if (block.type === 'user' && block.origin === 'skill-review') return <ReviewMarker text={block.text} />
  const action = block.type === 'user' && block.origin === 'a2ui' ? actionLineOf(block.text, block.actionSummary) : undefined
  if (block.type === 'user' && action !== undefined) return <ActionLine line={action} anchor={`user:${block.id}`} />
  if (block.type === 'user') {
    const editing = actions?.editing === block.id
    const versions = actions === null ? [] : versionGroups(actions.sessions, actions.session, block.id, block.id === env.replacementId)
    return (
      <div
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
      <Suspense fallback={<div className={styles['uiPending']} data-testid="a2ui-pending">Loading interface</div>}>
        <UiSurface block={block} sessionId={sessionId} />
      </Suspense>
    )
  }
  if (block.type === 'assistant') {
    const last = block.messageId === env.lastReplyId
    if (!last || actions === null) return <Markdown text={block.text} streaming={block.streaming} anchor={`assistant:${block.messageId}`} />
    return (
      <div data-bar-host="">
        <Markdown text={block.text} streaming={block.streaming} anchor={`assistant:${block.messageId}`} retry={env.point} />
        <div className={styles['replyFoot']}>{env.point !== null && env.idle && <ReplyBar text={block.text} point={env.point} />}</div>
      </div>
    )
  }
  return (
    <Fragment>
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
}

export const TranscriptRow = memo(function TranscriptRow({ segment, env }: RowProps) {
  return segment.kind === 'work' ? <WorkSegment group={segment.group} env={env} /> : <BlockSegment block={segment.block} env={env} />
}, sameRow)
