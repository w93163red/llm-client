import type { TranscriptEvent } from '@mishu/protocol'

export const REVIEW_MARKER = '[skill-review]'
export const REVIEW_DISPLAY = 'Skill review (automatic)'

export const DEFAULT_PROMPT = `Review this session for anything worth keeping in the skill library. You have run {toolCalls} tool calls since the library last changed.

The skill library is {library}. Write only there. Each skill is a folder with a SKILL.md and optional references/<topic>.md files.

Act when you see any of these:
- The user corrected your approach, or the order you did things in. Put the correction into the skill that governs that kind of task, as a step or a pitfall.
- The user corrected your style, format, verbosity or language. That belongs in the skill body.
- A non-trivial technique, fix or debugging path came up that a later session would have to rediscover.
- A skill you loaded turned out wrong, incomplete or stale. Patch it.

Write to the earliest fit: patch the skill in play, patch the skill that owns the topic, add a references/<topic>.md plus a one-line pointer from its SKILL.md, and only then create a new skill. Name a new skill after the class of task, never after a ticket, an error string or today's job.

Do not record broken environments (a missing binary, an unset credential, a stale path), claims that a tool cannot do something, transient errors that a retry fixed, one-off stories, or attempts that did not work.

Size limits: a SKILL.md body may not exceed {bodyLimit} characters and a references file may not exceed {refsLimit}. A file already over its limit may only shrink. Edits past a limit are undone.

{ownership}

End with one short line saying what you saved, or that nothing was worth saving. Nothing worth saving is a valid answer.`

export interface Ownership {
  readonly agent: readonly string[]
  readonly user: readonly string[]
  readonly autoUpdate: readonly string[]
}

export interface PromptInput {
  readonly template: string
  readonly toolCalls: number
  readonly library: string
  readonly bodyLimit: number
  readonly refsLimit: number
  readonly ownership: Ownership
  readonly digest?: string
}

function list(names: readonly string[]): string {
  return names.length === 0 ? 'none' : names.join(', ')
}

function ownershipText({ agent, user, autoUpdate }: Ownership): string {
  return [
    'Ownership: patch agent-owned skills freely. A skill the user owns is read-only: describe the change you would make in your reply instead, unless it allows auto-update. A skill missing from this list counts as the user\'s.',
    `Agent-owned: ${list(agent)}.`,
    `User-owned with auto-update: ${list(autoUpdate)}.`,
    `User-owned, read-only: ${list(user)}.`,
  ].join('\n')
}

export function buildReviewPrompt(input: PromptInput): string {
  const body = input.template
    .replaceAll('{toolCalls}', String(input.toolCalls))
    .replaceAll('{library}', input.library)
    .replaceAll('{bodyLimit}', String(input.bodyLimit))
    .replaceAll('{refsLimit}', String(input.refsLimit))
    .replaceAll('{ownership}', ownershipText(input.ownership))
  const marked = body.includes(REVIEW_MARKER) ? body : `${REVIEW_MARKER} ${body}`
  if (input.digest === undefined) return marked
  return `${marked}\n\nYou were not part of that session, so here is a digest of it, newest part last:\n\n${input.digest}`
}

const DIGEST_BUDGET = 12_000

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}...`
}

export function buildDigest(events: readonly TranscriptEvent[]): string {
  const lines: string[] = []
  for (const event of events) {
    if (event.kind === 'user') lines.push(`User: ${clip(event.text, 600)}`)
    else if (event.kind === 'assistant') lines.push(`Agent: ${clip(event.text, 800)}`)
    else if (event.kind === 'tool.start') lines.push(`Tool: ${clip(event.title, 120)}`)
  }
  const kept: string[] = []
  let used = 0
  for (const line of lines.toReversed()) {
    if (used + line.length > DIGEST_BUDGET) break
    kept.push(line)
    used += line.length + 1
  }
  return kept.toReversed().join('\n')
}
