import { Fragment, Suspense, lazy, memo } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import { actionLineOf } from '../a2ui/action-line.ts'
import type { RowWork } from '../conversation/row-work.ts'
import { workStatus } from '../conversation/work.ts'
import type { ProcessBlock, Segment } from '../conversation/work.ts'
import { formatClock } from '../lib/format.ts'
import { shallowEqual } from '../lib/shallow-equal.ts'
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
import { UserAttachments } from './UserAttachments.tsx'
import { UserEditor } from './UserEditor.tsx'
import { VersionSwitch } from './VersionSwitch.tsx'
import { WorkGroupRow } from './WorkGroupRow.tsx'
import { Bubble, BubbleContent } from './ui/bubble.tsx'
import { Button } from './ui/button.tsx'
import { Item, ItemContent } from './ui/item.tsx'
import { Marker, MarkerContent } from './ui/marker.tsx'
import { Message, MessageContent, MessageFooter } from './ui/message.tsx'

const PROCESS = 'mt-4 mb-3 flex flex-col gap-1'
const FOOTER = 'min-h-6 gap-1.5 px-0 tabular-nums'

const UiSurface = lazy(() => import('../a2ui/UiSurface.tsx').then((module) => ({ default: module.UiSurface })))

export interface RowEnv {
  readonly sessionId: string | undefined
  readonly live: boolean
  readonly idle: boolean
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

function sameStep(a: ProcessBlock, b: ProcessBlock): boolean {
  if (a.type === 'subagent' && b.type === 'subagent') return a.task === b.task && a.steps.length === b.steps.length && a.steps.every((step, i) => step === b.steps[i] || (step.type === 'subagent' && b.steps[i]?.type === 'subagent' && sameStep(step, b.steps[i])))
  return a === b
}

const ENV_USE: { readonly [K in keyof RowEnv]: 'every row' | 'work row' | 'user row' | 'reply row' | 'message row' | 'error row' } = {
  sessionId: 'every row',
  onMessage: 'every row',
  onOpenSubagent: 'every row',
  onOpenShells: 'every row',
  live: 'work row',
  actions: 'message row',
  replacementId: 'user row',
  idle: 'reply row',
  point: 'reply row',
  lastReplyId: 'reply row',
  onPickModel: 'error row',
}
const EVERY_ROW = (Object.keys(ENV_USE) as (keyof RowEnv)[]).filter((key) => ENV_USE[key] === 'every row')

function sameRow(prev: RowProps, next: RowProps): boolean {
  const a = prev.segment
  const b = next.segment
  const [p, n] = [prev.env, next.env]
  if (EVERY_ROW.some((key) => p[key] !== n[key])) return false
  if (a.kind === 'work') {
    if (b.kind !== 'work' || a.group.key !== b.group.key || a.group.steps.length !== b.group.steps.length) return false
    if (!a.group.steps.every((step, i) => sameStep(step, b.group.steps[i] as ProcessBlock))) return false
    return p.live === n.live && prev.work === next.work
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
  readonly work: RowWork
  readonly env: RowEnv
}

function Step({ step, env, work }: { step: ProcessBlock; env: RowEnv; work: RowWork }): ReactNode {
  const { onMessage, onOpenSubagent, onOpenShells } = env
  if (step.type === 'tool' || step.type === 'subagent') {
    const tool = step.type === 'tool' ? step : step.task
    const entry = step.type === 'subagent' ? work.subagents.get(tool.toolCallId) : undefined
    return (
      <div
        data-anchor={`tool:${tool.toolCallId}`}
        onContextMenu={(event) => {
          const child = work.children.get(tool.toolCallId)
          onMessage(event, { kind: 'tool', text: toolCopyText(tool), ...(child === undefined ? {} : { child }) })
        }}
      >
        {entry === undefined ? (
          <ToolRow tool={tool} child={work.children.get(tool.toolCallId)} waitingForApproval={work.waiting.has(tool.toolCallId)} onOpenShells={onOpenShells} />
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

function WorkSegment({ group, env, work }: { group: Extract<Segment, { kind: 'work' }>['group']; env: RowEnv; work: RowWork }) {
  const [only] = group.steps
  if (group.steps.length === 1 && only !== undefined) return <div className={PROCESS}><Step step={only} env={env} work={work} /></div>
  return (
    <div className={PROCESS}>
      <WorkGroupRow group={group} status={workStatus(group, work.waiting, env.live)}>
        {group.steps.map((step, i) => <Step key={stepKey(step, i)} step={step} env={env} work={work} />)}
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
      <Message
        align="end"
        className="mt-7 first:mt-0"
        data-anchor={`user:${block.id}`}
        data-bar-host=""
        onContextMenu={(event) => { onMessage(event, { kind: 'user', text: block.text, math: mathOf(event.target), link: linkOf(event.target), ...(actions === null ? {} : { user: { id: block.id, snapshot: block.snapshot === true } }) }) }}
      >
        <MessageContent className="gap-1">
          {block.images !== undefined && <ImageStrip images={block.images} />}
          {editing && <UserEditor block={block} />}
          {!editing && (block.text !== '' || (block.images === undefined && block.files === undefined)) && (
            <Bubble variant="muted" align="end">
              <BubbleContent className="math-scope whitespace-pre-wrap" data-testid="user-bubble"><MathText text={block.text} /></BubbleContent>
            </Bubble>
          )}
          {(block.files !== undefined || block.mentions !== undefined) && <UserAttachments files={block.files ?? []} mentions={block.mentions ?? []} />}
          <MessageFooter className={FOOTER}>
            {versions.map((group) => <VersionSwitch key={group.siblings.map((sibling) => sibling.id).join(',')} group={group} onOpen={actions?.open ?? (() => undefined)} />)}
            {!editing && <UserBar block={block} />}
            {block.replayed !== true && <span data-testid="user-time">{formatClock(block.at)}</span>}
          </MessageFooter>
        </MessageContent>
      </Message>
    )
  }
  if (block.type === 'ui') {
    return (
      <Suspense fallback={<div className="my-4 text-xs leading-[18px] text-muted-foreground" data-testid="a2ui-pending">Loading interface</div>}>
        <UiSurface block={block} sessionId={sessionId} />
      </Suspense>
    )
  }
  if (block.type === 'assistant') {
    const last = block.messageId === env.lastReplyId
    if (!last || actions === null) {
      return (
        <Message>
          <MessageContent className="gap-0"><Markdown text={block.text} streaming={block.streaming} anchor={`assistant:${block.messageId}`} /></MessageContent>
        </Message>
      )
    }
    return (
      <Message data-bar-host="">
        <MessageContent className="gap-0">
          <Markdown text={block.text} streaming={block.streaming} anchor={`assistant:${block.messageId}`} retry={env.point} />
          <MessageFooter className="mt-0.5 min-h-6 px-0">{env.point !== null && env.idle && <ReplyBar text={block.text} point={env.point} />}</MessageFooter>
        </MessageContent>
      </Message>
    )
  }
  return (
    <Fragment>
      {block.notices?.map((notice) => (
        <Marker key={notice} className="mt-2 px-3.5 text-xs text-muted-foreground/80" data-testid="notice-row"><MarkerContent>{notice}</MarkerContent></Marker>
      ))}
      <Item size="sm" className="my-3 border-transparent bg-destructive/10 text-destructive" role="alert" data-testid="error-row">
        <ItemContent className="gap-0 text-[13px] leading-5">
          <div>
            {block.endedTurn === true && <strong className="font-semibold">Turn failed. </strong>}
            {block.message}
          </div>
          {block.pickModel === true && (
            <div className="mt-2 flex items-center justify-between gap-3 text-xs leading-[18px]">
              <span>This request is over your per-minute token limit for the model.</span>
              {onPickModel !== undefined && (
                <Button variant="outline" size="xs" className="flex-none border-current bg-transparent text-inherit hover:bg-destructive/10 hover:text-inherit" data-testid="error-pick-model" onClick={onPickModel}>
                  Choose another model
                </Button>
              )}
            </div>
          )}
        </ItemContent>
      </Item>
    </Fragment>
  )
}

export const TranscriptRow = memo(function TranscriptRow({ segment, env, work }: RowProps) {
  return segment.kind === 'work' ? <WorkSegment group={segment.group} env={env} work={work} /> : <BlockSegment block={segment.block} env={env} />
}, sameRow)
