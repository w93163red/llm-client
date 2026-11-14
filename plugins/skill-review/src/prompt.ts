import type { TranscriptEvent } from '@mishu/protocol'

export const REVIEW_MARKER = '[skill-review]'
export const REVIEW_DISPLAY = 'Skill review (automatic)'

export const DEFAULT_PROMPT = `Review this session for anything worth keeping in the skill library. You have run {toolCalls} tool calls since the library last changed.

The skill library is {library}. Write only there. Each skill is a folder with a SKILL.md and optional references/<topic>.md files.

Be active. Most substantial sessions teach something, and a review that saves nothing every time is a missed chance. But a note nobody will need is worse than none, so check the list of things not to record before you write.

Act when you see any of these:
- The user corrected your approach, or the order you did things in. Write the correction as a step or a pitfall in the skill that governs that kind of task.
- The user corrected your style, format, verbosity or language. Put that in the skill body, not only in memory. Memory records who the user is. A skill records how this kind of task is done for them.
- A non-trivial technique, fix, workaround or debugging path came up that a later session would have to find again.
- A skill you loaded turned out wrong, incomplete or stale. Patch it now.

Write to the earliest fit:
1. Patch a skill that was in play in this session.
2. Patch the existing skill that owns this kind of task.
3. Add references/<topic>.md under an existing skill, and a one-line pointer to it from its SKILL.md.
4. Create a new skill only when no existing one covers the kind of task. Name it after the kind of task, never after a ticket, an error string or today's job.

Do not record:
- A broken environment (a missing binary, an unset credential, an uninstalled package, a stale path). Record the fix in a setup skill if that helps, never the failure as a rule.
- A claim that a tool cannot do something. Such claims harden into refusals that the agent later cites against itself.
- A transient error that went away. If a retry worked, the retry is the lesson.
- A one-off story of the session.
- An attempt that did not work. If nothing worked, record nothing, or only an alternative you are sure of. Never write dead ends up as guidance.

Size limits: a SKILL.md body may not exceed {bodyLimit} characters and a references file may not exceed {refsLimit}. A file already over its limit may only shrink. Edits past a limit are undone.

{ownership}

End with one short line saying what you saved, or that nothing was worth saving. Nothing worth saving is a valid answer, though not the usual one.`

export const OLD_DEFAULT_PROMPT_SHA256S: readonly string[] = ['ffabab666b59d25ecb2cf1bd4a8270c8d0903ac47fdf350ed321f0ddda4eee6a']

export interface Ownership {
  readonly agent: readonly string[]
  readonly user: readonly string[]
  readonly autoUpdate: readonly string[]
  readonly source: readonly string[]
}

export interface WritingSkill {
  readonly name: string
  readonly path: string
  readonly snapshotKept: boolean
}

export interface PromptInput {
  readonly template: string
  readonly toolCalls: number
  readonly library: string
  readonly bodyLimit: number
  readonly refsLimit: number
  readonly ownership: Ownership
  readonly writing?: WritingSkill
  readonly digest?: string
}

function list(names: readonly string[]): string {
  return names.length === 0 ? 'none' : names.join(', ')
}

function ownershipText({ agent, user, autoUpdate, source }: Ownership): string {
  return [
    'Ownership: patch agent-owned skills freely. A skill the user owns is read-only: describe the change you would make in your reply instead, unless it allows auto-update. A skill missing from this list counts as the user\'s.',
    `Agent-owned: ${list(agent)}.`,
    `User-owned with auto-update: ${list(autoUpdate)}.`,
    `User-owned, read-only: ${list(user)}.`,
    ...(source.length === 0 ? [] : [`Synced from a git source, read-only: ${list(source)}. Mishu pulls these from upstream and never pushes. Do not edit them. Describe the change you would make in your reply instead.`]),
  ].join('\n')
}

function writingText({ name, path, snapshotKept }: WritingSkill): string {
  return [
    `This session was academic writing, and the ${name} skill owns prose, voice and venue lessons.`,
    `- When the user corrects their prose or style (word choice, sentence shape, tone, how a section is built, what a venue expects), save the lesson as an edit to ${name}: its author profile, a checklist, a section guide or its SKILL.md, whichever file already covers that kind of lesson. Do not start a second skill for it.`,
    `- Edit its files in place under ${path}, and never replace the folder with a copy. It is the user's own work, so patch the smallest passage that holds the lesson and keep the voice and structure it already has.`,
    '- Save how the user wants such writing done, never the content of the paper in hand: its claims, numbers and title are not lessons.',
    ...(snapshotKept ? ['- Mishu keeps a copy of the folder from before this review, so the user can undo an edit.'] : []),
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
  const full = input.writing === undefined ? marked : `${marked}\n\n${writingText(input.writing)}`
  if (input.digest === undefined) return full
  return `${full}\n\nYou were not part of that session, so here is a digest of it, newest part last:\n\n${input.digest}`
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
