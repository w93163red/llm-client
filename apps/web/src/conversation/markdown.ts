import { micromark } from 'micromark'
import { cjkFriendlyExtension } from 'micromark-extension-cjk-friendly'
import { gfmTable, gfmTableHtml } from 'micromark-extension-gfm-table'
import { fencedRanges } from '../math/find.ts'
import { maskMath, restoreMath } from '../math/render.ts'
import type { MathRender } from '../math/render.ts'

const OPTIONS = { extensions: [gfmTable(), cjkFriendlyExtension()], htmlExtensions: [gfmTableHtml()] }

const PATH_CODE = /<code>([^<>\n]*?\.(pdf|md|markdown))<\/code>/gi

function linkFilePaths(html: string): string {
  return html.replace(PATH_CODE, (_match, path: string, extension: string) =>
    extension.toLowerCase() === 'pdf'
      ? `<code class="md-pdf" data-pdf="${path}" role="button" tabindex="0" title="Open in the PDF tab">${path}</code>`
      : `<code class="md-file" data-md="${path}" role="button" tabindex="0" title="Open in the Markdown tab">${path}</code>`)
}

export function renderMarkdown(source: string, streaming: boolean, math: MathRender | null = null): string {
  const masked = math === null ? null : maskMath(source, streaming, math)
  const html = linkFilePaths(masked === null || math === null ? micromark(source, OPTIONS) : restoreMath(micromark(masked.text, OPTIONS), masked, math))
  if (!streaming) return html
  const caret = '<span class="md-caret"></span>'
  const trimmed = html.trimEnd()
  return trimmed.endsWith('</p>') ? `${trimmed.slice(0, -4)}${caret}</p>` : `${html}${caret}`
}

const LINK_DEFINITION = /^ {0,3}\[[^\]]+\]:/m
const HTML_BLOCK = /^ {0,3}<[A-Za-z!/?]/m
const LIST_MARKER = /^(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/

export function splitBlocks(source: string): string[] {
  if (LINK_DEFINITION.test(source) || HTML_BLOCK.test(source)) return [source]
  const fences = fencedRanges(source)
  const blocks: string[] = []
  let start = 0
  let at = 0
  let blank = false
  for (const line of source.split('\n')) {
    const lineStart = at
    at += line.length + 1
    if (line.trim() === '') {
      if (!fences.some(([from, to]) => lineStart > from && lineStart < to)) blank = true
      continue
    }
    if (blank && /^\S/.test(line) && !LIST_MARKER.test(line)) {
      blocks.push(source.slice(start, lineStart))
      start = lineStart
    }
    blank = false
  }
  blocks.push(source.slice(start))
  return blocks
}
