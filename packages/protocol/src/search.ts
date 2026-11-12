import { z } from 'zod'
import { IsoTime } from './session.ts'

export const MARK_OPEN = '\uE000'
export const MARK_CLOSE = '\uE001'

export const MAX_HITS_PER_GROUP = 3

export const SearchHitKind = z.enum(['user', 'assistant', 'tool'])
export type SearchHitKind = z.infer<typeof SearchHitKind>

export const SearchHit = z.object({
  seq: z.number().int().nonnegative(),
  kind: SearchHitKind,
  ts: IsoTime,
  anchor: z.string().min(1),
  snippet: z.string(),
})
export type SearchHit = z.infer<typeof SearchHit>

export const SearchGroup = z.object({
  sessionId: z.string().min(1),
  title: z.string(),
  titleSnippet: z.string().nullable(),
  hits: z.array(SearchHit),
})
export type SearchGroup = z.infer<typeof SearchGroup>

export const SearchResponse = z.object({ indexing: z.boolean(), groups: z.array(SearchGroup) })
export type SearchResponse = z.infer<typeof SearchResponse>

export type SnippetPart = { readonly text: string; readonly match: boolean }

export function splitSnippet(snippet: string): SnippetPart[] {
  const parts: SnippetPart[] = []
  let match = false
  let text = ''
  for (const char of snippet) {
    if (char === MARK_OPEN || char === MARK_CLOSE) {
      if (text !== '') parts.push({ text, match })
      text = ''
      match = char === MARK_OPEN
    } else text += char
  }
  if (text !== '') parts.push({ text, match })
  return parts
}
