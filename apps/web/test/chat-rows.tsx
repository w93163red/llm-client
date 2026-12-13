import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { Segment } from '../src/conversation/work.ts'
import { LOAD_STEP, windowStart } from '../src/conversation/window.ts'
import { Markdown } from '../src/components/Markdown.tsx'
import { MathText } from '../src/components/MathText.tsx'
import { WorkingRow } from '../src/components/WorkingRow.tsx'
import { toolFacts, textOf } from '../src/chat/parts.ts'
import type { ChatApi } from '../src/chat/session-chat.ts'
import type { MishuMessage, MishuPart, ToolPart } from '../src/chat/types.ts'
import { useSessionChat } from '../src/chat/use-session-chat.ts'
import { jumpConsumed, peekPlace } from '../src/lib/scroll-place.ts'
import type { ChildLink } from '../src/components/ToolRow.tsx'

export const rowCounts = { reply: 0, bubble: 0, tool: 0, subagent: 0 }

export const resetCounts = () => {
  rowCounts.reply = 0
  rowCounts.bubble = 0
  rowCounts.tool = 0
  rowCounts.subagent = 0
}

const sameLink = (a: ChildLink | undefined, b: ChildLink | undefined) => a?.id === b?.id && a?.title === b?.title && a?.agent === b?.agent

const Reply = memo(function Reply({ id, text, streaming }: { id: string; text: string; streaming: boolean }) {
  rowCounts.reply += 1
  return <Markdown text={text} streaming={streaming} anchor={`assistant:${id}`} />
})

const Bubble = memo(function Bubble({ message }: { message: MishuMessage }) {
  rowCounts.bubble += 1
  return <div data-testid="user-bubble"><MathText text={textOf(message)} /></div>
})

const Tool = memo(
  function Tool({ part, link }: { part: ToolPart; link: ChildLink | undefined }) {
    rowCounts.tool += 1
    const facts = toolFacts(part)
    return <div data-testid="tool-row" data-status={facts.status} data-waiting={facts.approval !== undefined && facts.approval.approved === undefined}>{facts.title}{link === undefined ? '' : ` -> ${link.title}`}</div>
  },
  (before, after) => before.part === after.part && sameLink(before.link, after.link),
)

interface SubagentView {
  readonly id: string
  readonly label: string
  readonly state: string
}

const Subagent = memo(
  function Subagent({ part, entry }: { part: ToolPart; entry: SubagentView }) {
    rowCounts.subagent += 1
    return <div data-testid="subagent-step" data-subagent-id={part.toolCallId}>{entry.label}: {entry.state}</div>
  },
  (before, after) => before.part === after.part && before.entry.state === after.entry.state && before.entry.label === after.entry.label,
)

const isSubagent = (part: ToolPart) => typeof part.input === 'object' && part.input !== null && 'subagent_type' in part.input

function entryOf(part: ToolPart): SubagentView {
  const facts = toolFacts(part)
  const input = part.input as { subagent_type?: string }
  return { id: part.toolCallId, label: input.subagent_type ?? 'Subagent', state: facts.status === 'completed' ? 'done' : 'running' }
}

function PartView({ part, childOf }: { part: MishuPart; childOf: (id: string) => ChildLink | undefined }) {
  if (part.type === 'text') {
    const id = ((part.providerMetadata as { mishu?: { id?: string } } | undefined)?.mishu?.id) ?? ''
    return <Reply id={id} text={part.text} streaming={part.state === 'streaming'} />
  }
  if (part.type === 'dynamic-tool') return isSubagent(part) ? <Subagent part={part} entry={entryOf(part)} /> : <Tool part={part} link={childOf(part.toolCallId)} />
  return null
}

const Row = memo(function Row({ message, childOf }: { message: MishuMessage; childOf: (id: string) => ChildLink | undefined }) {
  if (message.role === 'user') return <Bubble message={message} />
  return <div data-testid="assistant-message">{message.parts.map((part, index) => <PartView key={index} part={part} childOf={childOf} />)}</div>
})

function Composer() {
  const [value, setValue] = useState('')
  return <textarea role="combobox" aria-label="Message" value={value} onChange={(event) => { setValue(event.target.value) }} />
}

export function ChatTranscript({ sessionId, api, childOf = () => undefined }: { sessionId: string; api: ChatApi; childOf?: (id: string) => ChildLink | undefined }) {
  const { messages, run } = useSessionChat(sessionId, undefined, api)
  return (
    <div>
      <div data-testid="transcript">
        {messages.map((message) => <Row key={message.id} message={message} childOf={childOf} />)}
      </div>
      {run.state === 'running' && <WorkingRow agent="claude" since={run.since} shellsInBackground={0} onOpenShells={() => undefined} />}
      <Composer />
    </div>
  )
}

function segmentsOf(messages: readonly MishuMessage[]): Segment[] {
  return messages.map((message): Segment => ({
    kind: 'item',
    item: message.role === 'user'
      ? { type: 'user', id: message.id, text: textOf(message), at: message.metadata?.at ?? '' }
      : { type: 'assistant', key: message.id, messageId: message.id, text: textOf(message), streaming: false },
  }))
}

export function ChatWindow({ sessionId, api, jump }: { sessionId: string; api: ChatApi; jump?: { anchor: string; nonce: number } }) {
  const { messages, synced } = useSessionChat(sessionId, undefined, api)
  const segments = useMemo(() => segmentsOf(messages), [messages])
  const mounted = useRef<number | undefined>(undefined)
  const [earlier, setEarlier] = useState<number | null>(null)
  if (synced && mounted.current === undefined) {
    const remembered = peekPlace(sessionId)
    const wanted = [...(remembered?.kind === 'anchor' ? [remembered.anchor] : []), ...(jump !== undefined && !jumpConsumed(sessionId, jump.nonce) ? [jump.anchor] : [])]
    mounted.current = windowStart(segments, wanted)
  }
  const wantedNow = jump === undefined ? [] : [jump.anchor]
  const start = Math.min(earlier ?? mounted.current ?? windowStart(segments, []), windowStart(segments, wantedNow))
  const showEarlier = () => { setEarlier(Math.max(0, start - LOAD_STEP)) }
  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = sentinel.current
    if (node === null) return undefined
    const observer = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) showEarlier() })
    observer.observe(node)
    return () => { observer.disconnect() }
  })
  return (
    <div>
      {start > 0 && <div ref={sentinel}><button type="button" data-testid="load-earlier" onClick={showEarlier}>Show earlier messages</button></div>}
      {segments.slice(start).map((segment) => {
        const item = segment.kind === 'item' ? segment.item : null
        const anchor = item?.type === 'user' ? `user:${item.id}` : item?.type === 'assistant' ? `assistant:${item.messageId}` : ''
        return <div key={anchor} data-anchor={anchor} />
      })}
    </div>
  )
}
