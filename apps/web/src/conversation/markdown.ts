import { micromark } from 'micromark'
import { maskMath, restoreMath } from '../math/render.ts'
import type { MathRender } from '../math/render.ts'

const PDF_CODE = /<code>([^<>\n]*?\.pdf)<\/code>/gi

function linkPdfPaths(html: string): string {
  return html.replace(PDF_CODE, (_match, path: string) => `<code class="md-pdf" data-pdf="${path}" role="button" tabindex="0" title="Open in the PDF tab">${path}</code>`)
}

export function renderMarkdown(source: string, streaming: boolean, math: MathRender | null = null): string {
  const masked = math === null ? null : maskMath(source)
  const html = linkPdfPaths(masked === null || math === null ? micromark(source) : restoreMath(micromark(masked.text), masked, math))
  if (!streaming) return html
  const caret = '<span class="md-caret"></span>'
  const trimmed = html.trimEnd()
  return trimmed.endsWith('</p>') ? `${trimmed.slice(0, -4)}${caret}</p>` : `${html}${caret}`
}
