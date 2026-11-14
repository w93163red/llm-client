import type { MathPiece } from './find.ts'
import { findMath } from './find.ts'

export type MathRender = (tex: string, display: boolean) => string | null

export const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export interface MaskedMarkdown {
  readonly text: string
  readonly pieces: readonly MathPiece[]
  readonly marker: string
}

function freshMarker(source: string): string {
  let marker = 'zqmath'
  while (source.includes(marker)) marker += 'q'
  return marker
}

export function maskMath(source: string): MaskedMarkdown | null {
  const pieces = findMath(source)
  if (pieces.length === 0) return null
  const marker = freshMarker(source)
  let text = ''
  let at = 0
  for (const [index, piece] of pieces.entries()) {
    text += `${source.slice(at, piece.start)}${marker}${String(index)}x`
    at = piece.end
  }
  return { text: text + source.slice(at), pieces, marker }
}

export function restoreMath(html: string, masked: MaskedMarkdown, render: MathRender): string {
  const sentinel = `${masked.marker}(\\d+)x`
  const token = new RegExp(`<(/?)([a-zA-Z][a-zA-Z0-9]*)\\b[^>]*>|${sentinel}`, 'g')
  const inTag = new RegExp(sentinel, 'g')
  let codeDepth = 0
  return html.replace(token, (match: string, closing: string | undefined, tag: string | undefined, index: string | undefined) => {
    if (tag !== undefined) {
      const name = tag.toLowerCase()
      if (name === 'code' || name === 'pre') codeDepth = Math.max(0, codeDepth + (closing === '/' ? -1 : 1))
      return match.replace(inTag, (_found, k: string) => escapeHtml(masked.pieces[Number(k)]?.raw ?? ''))
    }
    const piece = masked.pieces[Number(index)]
    if (piece === undefined) return match
    if (codeDepth > 0) return escapeHtml(piece.raw)
    return render(piece.tex, piece.display) ?? escapeHtml(piece.raw)
  })
}
