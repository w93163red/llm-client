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

export const canDraw = (piece: MathPiece, render: MathRender): boolean => piece.fence === null || piece.fence.every((tex) => render(tex, true) !== null)

export function maskMath(source: string, streaming = false, render: MathRender | null = null): MaskedMarkdown | null {
  const pieces = findMath(source, streaming).filter((piece) => render === null || canDraw(piece, render))
  if (pieces.length === 0) return null
  const marker = freshMarker(source)
  let text = ''
  let at = 0
  for (const [index, piece] of pieces.entries()) {
    const gap = piece.fence === null ? '' : '\n\n'
    text += `${source.slice(at, piece.start)}${gap}${marker}${String(index)}x${gap}`
    at = piece.end
  }
  return { text: text + source.slice(at), pieces, marker }
}

export const MATH_ERROR_TITLE = 'KaTeX could not draw this formula'

export interface MathMark {
  readonly className: string
  readonly html: string
  readonly title: string | undefined
}

export const FENCE_BUTTON_ATTRIBUTE = 'data-math-fence'

function fenceMark(piece: MathPiece, render: MathRender): MathMark {
  const drawn = (piece.fence ?? []).map((tex) => render(tex, true) ?? '').join('')
  const toggle = `<button type="button" class="math-fence-button" ${FENCE_BUTTON_ATTRIBUTE}="toggle" aria-pressed="false"><span class="math-fence-to-source">Source</span><span class="math-fence-to-formula">Formula</span></button>`
  const copy = `<button type="button" class="math-fence-button" ${FENCE_BUTTON_ATTRIBUTE}="copy">Copy</button>`
  return {
    className: 'math math-fence',
    html: `<span class="math-fence-bar">${toggle}${copy}</span><span class="math-fence-view">${drawn}</span><code class="math-fence-source">${escapeHtml(piece.tex)}</code>`,
    title: undefined,
  }
}

export function mathMark(piece: MathPiece, render: MathRender, inline = false): MathMark {
  if (piece.fence !== null) return fenceMark(piece, render)
  const display = piece.display && !inline
  const kind = display ? 'math-block' : 'math-inline'
  if (piece.pending) return { className: `math ${kind} math-pending`, html: escapeHtml(piece.raw), title: undefined }
  const html = render(piece.tex, display) ?? (inline && piece.display ? render(piece.tex, true) : null)
  if (html === null) return { className: `math ${kind} math-error`, html: escapeHtml(piece.raw), title: MATH_ERROR_TITLE }
  return { className: `math ${kind}`, html, title: undefined }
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
    const mark = mathMark(piece, render)
    const title = mark.title === undefined ? '' : ` title="${mark.title}"`
    return `<span class="${mark.className}" data-math="${escapeHtml(piece.raw)}"${title}>${mark.html}</span>`
  })
}
