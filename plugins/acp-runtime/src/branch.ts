import { TranscriptEvent } from '@mishu/protocol'
import type { EventDraft, FileChanges, FilePreview, PromptFile, TranscriptEventOf } from '@mishu/protocol'
import type { CleanupReport, CleanupRequest, SnapshotResult } from './checkpoints.ts'
import type { PromptAttachments } from './sessions.ts'

export interface Checkpoints {
  snapshot(sessionId: string, cwd: string): Promise<SnapshotResult>
  preview(cwd: string, snapshot: string): Promise<FilePreview>
  restore(sessionId: string, cwd: string, snapshot: string): Promise<{ readonly undo: SnapshotResult; readonly changes: FileChanges }>
  forget(sessionId: string): Promise<void>
  cleanup?(request: CleanupRequest): Promise<CleanupReport>
}

export type UserEvent = TranscriptEventOf<'user'>

export interface NativeCut {
  readonly carried: readonly TranscriptEvent[]
  readonly forkMessageId: string
  readonly dropped: number
  readonly fromReplayedContext: boolean
}

export interface BranchPlan {
  readonly user: UserEvent
  readonly before: readonly TranscriptEvent[]
  readonly turns: number
  readonly native: NativeCut | null
}

const REPLAY_LIMIT_CHARS = 100_000

const isUserTurn = (event: TranscriptEvent): event is UserEvent => event.kind === 'user' && event.origin === undefined

export function planBranch(events: readonly TranscriptEvent[], userId: string): BranchPlan | undefined {
  const index = events.findIndex((event) => event.kind === 'user' && event.id === userId)
  const user = events[index]
  if (user?.kind !== 'user') return undefined
  const before = events.slice(0, index)
  const turns = before.filter(isUserTurn).length
  const answer = before.findLastIndex((event) => event.kind === 'assistant' || event.kind === 'assistant.delta')
  const last = before[answer]
  if (turns === 0 || (last?.kind !== 'assistant' && last?.kind !== 'assistant.delta')) return { user, before, turns, native: null }
  const carried = before.slice(0, answer + 1)
  return {
    user,
    before,
    turns,
    native: { carried, forkMessageId: last.messageId, dropped: before.slice(answer + 1).filter(isUserTurn).length, fromReplayedContext: last.carried === true },
  }
}

export function openToolEnds(events: readonly TranscriptEvent[]): EventDraft[] {
  const open = new Set<string>()
  for (const event of events) {
    if (event.kind === 'tool.start') open.add(event.toolCallId)
    if (event.kind === 'tool.end') open.delete(event.toolCallId)
  }
  return [...open].map((toolCallId) => ({ kind: 'tool.end', toolCallId, ok: false, output: '', fullOutputLength: 0, durationMs: 0 }))
}

export function carriedCopy(events: readonly TranscriptEvent[], closing: readonly EventDraft[]): TranscriptEvent[] {
  const ts = events.at(-1)?.ts ?? new Date(0).toISOString()
  const all: TranscriptEvent[] = [...events, ...closing.map((draft) => TranscriptEvent.parse({ ...draft, seq: 0, ts }))]
  return all.map((event, index) => ({ ...event, seq: index + 1, carried: true as const }))
}

export function checkpointOf(events: readonly TranscriptEvent[], userId: string): TranscriptEventOf<'checkpoint'> | undefined {
  const found = events.findLast((event) => event.kind === 'checkpoint' && event.userId === userId)
  return found?.kind === 'checkpoint' ? found : undefined
}

export function attachmentsOf(user: UserEvent): PromptAttachments {
  const files: PromptFile[] = (user.files ?? []).map(({ id, name }) => ({ id, name }))
  return { images: user.images.map((image) => image.id), files, mentions: user.mentions ?? [] }
}

interface Said {
  readonly role: 'User' | 'Assistant'
  readonly text: string
}

function conversationOf(events: readonly TranscriptEvent[]): Said[] {
  const said: Said[] = []
  const assistant = new Map<string, number>()
  for (const event of events) {
    if (event.kind === 'user' && event.origin === undefined) {
      if (event.text.trim() !== '') said.push({ role: 'User', text: event.text })
    } else if (event.kind === 'assistant') {
      const at = assistant.get(event.messageId)
      if (at === undefined) {
        assistant.set(event.messageId, said.length)
        said.push({ role: 'Assistant', text: event.text })
      } else {
        said[at] = { role: 'Assistant', text: event.text }
      }
    } else if (event.kind === 'assistant.delta') {
      const at = assistant.get(event.messageId)
      if (at === undefined) {
        assistant.set(event.messageId, said.length)
        said.push({ role: 'Assistant', text: event.text })
      } else {
        const existing = said[at]
        if (existing !== undefined) said[at] = { role: existing.role, text: existing.text + event.text }
      }
    }
  }
  return said.filter((entry) => entry.text.trim() !== '')
}

export function replayPreamble(events: readonly TranscriptEvent[]): string {
  const said = conversationOf(events)
  if (said.length === 0) return ''
  const lines = said.map(({ role, text }) => `${role}: ${text.trim()}`)
  let kept = lines.length
  let size = lines.reduce((sum, line) => sum + line.length + 2, 0)
  while (kept > 1 && size > REPLAY_LIMIT_CHARS) {
    kept -= 1
    size -= (lines[lines.length - kept - 1]?.length ?? 0) + 2
  }
  const omitted = lines.length - kept
  return [
    'This conversation continues an earlier one. Mishu is replaying it to you as plain text, because you cannot cut your own memory at a point. Tool calls, thinking and file contents are not included.',
    '',
    ...(omitted > 0 ? [`[${String(omitted)} earlier messages omitted]`, ''] : []),
    ...lines.slice(lines.length - kept).flatMap((line) => [line, '']),
    'The new message follows.',
    '',
    '',
  ].join('\n')
}

export const WHY_BEFORE_IMPORT = 'This message is from before the session was imported. Mishu did not watch the files then, so only the conversation can be rewound.'

export function importedBefore(events: readonly TranscriptEvent[], userId: string): boolean {
  const user = events.findIndex((event) => event.kind === 'user' && event.id === userId)
  return user >= 0 && user < events.findLastIndex((event) => event.kind === 'imported')
}
