import { z } from 'zod'

export const Epoch = z.string().regex(/^[0-9a-f]{8}$/).brand<'Epoch'>()
export type Epoch = z.infer<typeof Epoch>

export interface Cursor {
  readonly epoch: Epoch
  readonly seq: number
}

export type CursorResolution =
  | { readonly kind: 'resume'; readonly afterSeq: number }
  | { readonly kind: 'reset'; readonly reason: 'stale-epoch' | 'malformed' }

const CURSOR = /^([0-9a-f]{8})\.(0|[1-9][0-9]*)$/

export function newEpoch(): Epoch {
  const bytes = crypto.getRandomValues(new Uint8Array(4))
  return Epoch.parse(Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(''))
}

export function formatCursor(cursor: Cursor): string {
  return `${cursor.epoch}.${String(cursor.seq)}`
}

export function parseCursor(raw: string): Cursor | null {
  const match = CURSOR.exec(raw)
  if (!match?.[1] || !match[2]) return null
  const seq = Number(match[2])
  if (!Number.isSafeInteger(seq)) return null
  return { epoch: Epoch.parse(match[1]), seq }
}

export function resolveCursor(raw: string, currentEpoch: Epoch): CursorResolution {
  const cursor = parseCursor(raw)
  if (cursor === null) return { kind: 'reset', reason: 'malformed' }
  if (cursor.epoch !== currentEpoch) return { kind: 'reset', reason: 'stale-epoch' }
  return { kind: 'resume', afterSeq: cursor.seq }
}
