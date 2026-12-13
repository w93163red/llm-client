import { Fragment, Suspense, lazy, memo } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import { actionLineOf } from '../a2ui/action-line.ts'
import type { RowWork } from '../conversation/row-work.ts'
import { workStatus } from '../conversation/work.ts'
import type { ProcessStep, Segment } from '../conversation/work.ts'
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
  const { item } = segment
  if (item.type === 'review') return item.entry.id
  if (item.type === 'imported') return `imported-${String(index)}`
  if (item.type === 'branch') return `branch-${item.beforeUserId}`
  if (item.type === 'user') return item.id
  if (item.type === 'ui') return `ui-${item.surfaceId}-${String(item.since)}`
  if (item.type === 'assistant') return item.messageId
  return `error-${String(index)}`
}

function sameStep(a: ProcessStep, b: ProcessStep): boolean {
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
    if (!a.group.steps.every((step, i) => sameStep(step, b.group.steps[i] as ProcessStep))) return false
    return p.live === n.live && prev.work === next.work
  }
  if (b.kind !== 'item' || a.item !== b.item) return false
  const { item } = b
  if (item.type === 'user') return p.actions === n.actions && p.replacementId === n.replacementId
  if (item.type === 'assistant') {
    const last = item.messageId === n.lastReplyId
    if (!last && item.messageId !== p.lastReplyId) return true
    return last === (item.messageId === p.lastReplyId) && p.actions === n.actions && p.idle === n.idle && shallowEqual(p.point, n.point)
  }
  if (item.type === 'error') return p.onPickModel === n.onPickModel
  return true
}

interface RowProps {
  readonly segment: Segment
  readonly work: RowWork
  readonly env: RowEnv
}

function Step({ step, env, work }: { step: ProcessStep; env: RowEnv; work: RowWork }): ReactNode {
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
  if (step.type === 'reasoning') return <ReasoningRow reasoning={step} />
  return <PlanRow plan={step} />
}

function stepKey(step: ProcessStep, position: number): string {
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

function ItemSegment({ item, env }: { item: Extract<Segment, { kind: 'item' }>['item']; env: RowEnv }) {
  const { actions, sessionId, onMessage, onPickModel } = env
  if (item.type === 'review') return <ReviewRow entry={item.entry} />
  if (item.type === 'imported') return <ImportedMarker block={item} />
  if (item.type === 'branch') return <BranchMarker block={item} />
  if (item.type === 'user' && item.origin === 'skill-review') return <ReviewMarker text={item.text} />
  const action = item.type === 'user' && item.origin === 'a2ui' ? actionLineOf(item.text, item.actionSummary) : undefined
  if (item.type === 'user' && action !== undefined) return <ActionLine line={action} anchor={`user:${item.id}`} />
  if (item.type === 'user') {
    const editing = actions?.editing === item.id
    const versions = actions === null ? [] : versionGroups(actions.sessions, actions.session, item.id, item.id === env.replacementId)
    return (
      <Message
        align="end"
        className="mt-7 first:mt-0"
        data-anchor={`user:${item.id}`}
        data-bar-host=""
        onContextMenu={(event) => { onMessage(event, { kind: 'user', text: item.text, math: mathOf(event.target), link: linkOf(event.target), ...(actions === null ? {} : { user: { id: item.id, snapshot: item.snapshot === true } }) }) }}
      >
        <MessageContent className="gap-1">
          {item.images !== undefined && <ImageStrip images={item.images} />}
          {editing && <UserEditor block={item} />}
          {!editing && (item.text !== '' || (item.images === undefined && item.files === undefined)) && (
            <Bubble variant="muted" align="end">
              <BubbleContent className="math-scope whitespace-pre-wrap" data-testid="user-bubble"><MathText text={item.text} /></BubbleContent>
            </Bubble>
          )}
          {(item.files !== undefined || item.mentions !== undefined) && <UserAttachments files={item.files ?? []} mentions={item.mentions ?? []} />}
          <MessageFooter className={FOOTER}>
            {versions.map((group) => <VersionSwitch key={group.siblings.map((sibling) => sibling.id).join(',')} group={group} onOpen={actions?.open ?? (() => undefined)} />)}
            {!editing && <UserBar block={item} />}
            {item.replayed !== true && <span data-testid="user-time">{formatClock(item.at)}</span>}
          </MessageFooter>
        </MessageContent>
      </Message>
    )
  }
  if (item.type === 'ui') {
    return (
      <Suspense fallback={<div className="my-4 text-xs leading-[18px] text-muted-foreground" data-testid="a2ui-pending">Loading interface</div>}>
        <UiSurface block={item} sessionId={sessionId} />
      </Suspense>
    )
  }
  if (item.type === 'assistant') {
    const last = item.messageId === env.lastReplyId
    if (!last || actions === null) {
      return (
        <Message>
          <MessageContent className="gap-0"><Markdown text={item.text} streaming={item.streaming} anchor={`assistant:${item.messageId}`} /></MessageContent>
        </Message>
      )
    }
    return (
      <Message data-bar-host="">
        <MessageContent className="gap-0">
          <Markdown text={item.text} streaming={item.streaming} anchor={`assistant:${item.messageId}`} retry={env.point} />
          <MessageFooter className="mt-0.5 min-h-6 px-0">{env.point !== null && env.idle && <ReplyBar text={item.text} point={env.point} />}</MessageFooter>
        </MessageContent>
      </Message>
    )
  }
  return (
    <Fragment>
      {item.notices?.map((notice) => (
        <Marker key={notice} className="mt-2 px-3.5 text-xs text-muted-foreground/80" data-testid="notice-row"><MarkerContent>{notice}</MarkerContent></Marker>
      ))}
      <Item size="sm" className="my-3 border-transparent bg-destructive/10 text-destructive" role="alert" data-testid="error-row">
        <ItemContent className="gap-0 text-[13px] leading-5">
          <div>
            {item.endedTurn === true && <strong className="font-semibold">Turn failed. </strong>}
            {item.message}
          </div>
          {item.pickModel === true && (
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
  return segment.kind === 'work' ? <WorkSegment group={segment.group} env={env} work={work} /> : <ItemSegment item={segment.item} env={env} />
}, sameRow)
