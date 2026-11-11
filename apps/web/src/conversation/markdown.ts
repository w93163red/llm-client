import { micromark } from 'micromark'

// micromark escapes raw HTML in the source by default, so the result is safe to inject.
export function renderMarkdown(source: string, streaming: boolean): string {
  const html = micromark(source)
  if (!streaming) return html
  const caret = '<span class="md-caret"></span>'
  const trimmed = html.trimEnd()
  return trimmed.endsWith('</p>') ? `${trimmed.slice(0, -4)}${caret}</p>` : `${html}${caret}`
}
