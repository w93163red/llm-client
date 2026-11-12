import { MARK_CLOSE, MARK_OPEN } from '@mishu/protocol'

export const TRIGRAM_MIN = 3
const BEFORE = 36
const AFTER = 90

export function usesFts(query: string): boolean {
  return Array.from(query).length >= TRIGRAM_MIN
}

export function ftsPhrase(query: string): string {
  return `"${query.replaceAll('"', '""')}"`
}

export function likePattern(query: string): string {
  return `%${query.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')}%`
}

function matcher(query: string): RegExp {
  return new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu')
}

export function markedWindow(text: string, query: string): string | null {
  const found = matcher(query).exec(text)
  if (found === null) return null
  const chars = Array.from(text.slice(0, found.index))
  const hit = found[0]
  const tail = Array.from(text.slice(found.index + hit.length))
  const head = chars.slice(-BEFORE).join('')
  const rest = tail.slice(0, AFTER).join('')
  return `${chars.length > BEFORE ? '…' : ''}${head}${MARK_OPEN}${hit}${MARK_CLOSE}${rest}${tail.length > AFTER ? '…' : ''}`
}
