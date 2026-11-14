import type { PdfPosition } from './viewer.ts'

const saved = new Map<string, PdfPosition>()

export const positionKey = (sessionId: string, path: string): string => `${sessionId}|${path}`

export function savePosition(key: string, position: PdfPosition | null): void {
  if (position !== null) saved.set(key, position)
}

export function savedPosition(key: string): PdfPosition | null {
  return saved.get(key) ?? null
}
