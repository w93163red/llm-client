import type { AgentCommand } from '@mishu/protocol'

export const COMPLETION_PREFIX = { command: '/', mention: '@', skill: '$' } as const
export type CompletionKind = keyof typeof COMPLETION_PREFIX

export interface CompletionTrigger {
  readonly kind: CompletionKind
  readonly query: string
  readonly start: number
  readonly end: number
}

export type Completion =
  | { readonly kind: 'command' | 'skill'; readonly items: readonly AgentCommand[] }
  | { readonly kind: 'mention'; readonly items: readonly string[] }
  | null

const WHITESPACE = /\s/
const OPENING_BRACKETS = '([{<'

function wordEnd(text: string, from: number): number {
  let end = from
  while (end < text.length && !WHITESPACE.test(text.charAt(end))) end += 1
  return end
}

function atBoundary(text: string, at: number): boolean {
  return at === 0 || WHITESPACE.test(text.charAt(at - 1)) || OPENING_BRACKETS.includes(text.charAt(at - 1))
}

export function completionAt(text: string, caret: number, skills = true): CompletionTrigger | null {
  if (caret < 0 || caret > text.length) return null
  const before = text.slice(0, caret)
  if (before.startsWith('/') && !WHITESPACE.test(before)) {
    return { kind: 'command', query: before.slice(1), start: 0, end: wordEnd(text, caret) }
  }
  for (let at = caret - 1; at >= 0; at -= 1) {
    const char = text.charAt(at)
    if (WHITESPACE.test(char)) return null
    if ((char === '@' || (skills && char === '$')) && atBoundary(text, at)) {
      return { kind: char === '@' ? 'mention' : 'skill', query: text.slice(at + 1, caret), start: at, end: wordEnd(text, caret) }
    }
  }
  return null
}

export function filterCommands(commands: readonly AgentCommand[], query: string): AgentCommand[] {
  const needle = query.toLowerCase()
  const rank = (command: AgentCommand): number | null => {
    const name = command.name.toLowerCase()
    if (name.startsWith(needle)) return 0
    if (name.includes(needle)) return 1
    return command.description.toLowerCase().includes(needle) ? 2 : null
  }
  return commands
    .flatMap((command) => {
      const score = rank(command)
      return score === null ? [] : [{ command, score }]
    })
    .sort((a, b) => a.score - b.score)
    .map((entry) => entry.command)
}

export interface Edited {
  readonly text: string
  readonly caret: number
}

export function applyCompletion(text: string, trigger: CompletionTrigger, token: string): Edited {
  const after = text.slice(trigger.end)
  const gap = WHITESPACE.test(after.charAt(0)) ? '' : ' '
  return { text: `${text.slice(0, trigger.start)}${token}${gap}${after}`, caret: trigger.start + token.length + 1 }
}

function tokenAt(text: string, path: string): number {
  const token = `@${path}`
  for (let at = text.indexOf(token); at >= 0; at = text.indexOf(token, at + 1)) {
    const end = at + token.length
    if (atBoundary(text, at) && (end === text.length || WHITESPACE.test(text.charAt(end)))) return at
  }
  return -1
}

export function mentionsStillIn(text: string, recorded: readonly string[]): string[] {
  return [...new Set(recorded)].filter((path) => tokenAt(text, path) >= 0)
}

export function withoutMention(text: string, path: string): string {
  const at = tokenAt(text, path)
  if (at < 0) return text
  const end = at + path.length + 1
  return `${text.slice(0, at)}${WHITESPACE.test(text.charAt(end)) ? text.slice(end + 1) : text.slice(end)}`
}
