import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import { renderMarkdown, splitBlocks } from '../conversation/markdown.ts'
import { rewriteDocument } from '../conversation/document.ts'
import type { DocumentContext } from '../conversation/document.ts'
import { cx } from '../lib/cx.ts'
import { headingSlugs, safeDecode } from '../lib/docPath.ts'
import { useMathRender } from '../math/useMath.ts'
import type { MathRender } from '../math/render.ts'
import { useApi } from '../state/api-context.tsx'
import { useMarkdownList, useMarkdownText } from '../state/useMarkdownFiles.ts'
import { useWritingUi } from '../state/writing.tsx'
import { Select } from './Fields.tsx'
import markdownStyles from './Markdown.module.css'
import styles from './MarkdownPanel.module.css'
import { Alert } from './ui/alert.tsx'

const EMPTY = 'px-5 py-6 text-[13px]/5 text-muted-foreground'
const BOLD = 'font-semibold text-foreground/80 [overflow-wrap:anywhere]'

const scrolls = new Map<string, number>()

const scrollKey = (sessionId: string, path: string): string => `${sessionId}|${path}`

const Block = memo(function Block({ source, math, context }: { source: string; math: MathRender | null; context: DocumentContext }) {
  const html = useMemo(() => rewriteDocument(renderMarkdown(source, false, math), context), [source, math, context])
  return <div className={markdownStyles['block']} dangerouslySetInnerHTML={{ __html: html }} />
})

function scrollToHeading(root: HTMLElement, anchor: string): void {
  const headings = [...root.querySelectorAll('h1, h2, h3, h4, h5, h6')]
  const index = headingSlugs(headings.map((heading) => heading.textContent)).indexOf(anchor.toLowerCase())
  headings[index]?.scrollIntoView({ block: 'start' })
}

function FileSelect({ files, value, onChange }: { files: readonly string[]; value: string; onChange: (path: string) => void }) {
  return (
    <Select className="min-w-0 max-w-full flex-1 text-ellipsis" aria-label="Markdown file" data-testid="markdown-file" value={value} onChange={(event) => { onChange(event.target.value) }}>
      {files.map((path) => <option key={path} value={path}>{path}</option>)}
    </Select>
  )
}

export function MarkdownPanel({ sessionId }: { sessionId: string }) {
  const api = useApi()
  const { markdown, openMarkdown, openPdf } = useWritingUi()
  const list = useMarkdownList(api, sessionId)
  const [first, setFirst] = useState<string | null>(null)
  const newest = list.files[0]?.path ?? null
  if (first === null && newest !== null) setFirst(newest)
  const chosen = markdown ?? first ?? newest
  const { text, path: shown, error } = useMarkdownText(api, sessionId, chosen)
  const current = shown ?? chosen
  const math = useMathRender(text ?? '')
  const page = useRef<HTMLDivElement>(null)
  const doc = useRef<HTMLDivElement>(null)
  const restored = useRef<string | null>(null)
  const pendingAnchor = useRef('')
  const key = chosen === null ? null : scrollKey(sessionId, chosen)
  const context = useMemo<DocumentContext>(() => ({ file: current ?? '', mediaUrl: (path) => api.writing.mediaUrl(sessionId, path) }), [api, sessionId, current])
  const blocks = useMemo(() => splitBlocks(text ?? ''), [text])

  useLayoutEffect(() => {
    if (key === null || text === null || restored.current === key) return
    restored.current = key
    if (page.current !== null) page.current.scrollTop = scrolls.get(key) ?? 0
    if (pendingAnchor.current !== '' && doc.current !== null) scrollToHeading(doc.current, pendingAnchor.current)
    pendingAnchor.current = ''
  }, [key, text])

  const follow = useCallback((path: string, anchor: string) => {
    if (path === current) {
      if (anchor !== '' && doc.current !== null) scrollToHeading(doc.current, anchor)
      return
    }
    pendingAnchor.current = anchor
    openMarkdown(path)
  }, [current, openMarkdown])

  const activate = (event: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Element)) return
    const link = event.target.closest('a')
    if (link !== null) {
      if (link.getAttribute('target') === '_blank') return
      event.preventDefault()
      const markdownPath = link.getAttribute('data-md-path')
      const pdfPath = link.getAttribute('data-pdf')
      const href = link.getAttribute('href') ?? ''
      if (markdownPath !== null) follow(markdownPath, link.getAttribute('data-md-anchor') ?? '')
      else if (pdfPath !== null) openPdf(pdfPath)
      else if (href.startsWith('#') && doc.current !== null) scrollToHeading(doc.current, safeDecode(href.slice(1)))
      return
    }
    const code = event.target.closest('code')
    const codeMarkdown = code?.getAttribute('data-md') ?? null
    const codePdf = code?.getAttribute('data-pdf') ?? null
    if (codeMarkdown !== null) follow(codeMarkdown, '')
    else if (codePdf !== null) openPdf(codePdf)
  }

  const files = list.files.map((file) => file.path)
  const selectable = current === null || files.includes(current) ? files : [current, ...files]

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background" data-testid="markdown-panel">
      {chosen !== null && (
        <div className="flex flex-none items-center gap-1 border-b px-2 py-1.5">
          <FileSelect files={selectable} value={current ?? chosen} onChange={openMarkdown} />
          {list.truncated && <span className="flex-none text-xs whitespace-nowrap text-muted-foreground">newest only</span>}
        </div>
      )}
      <div
        ref={page}
        className="relative min-h-0 flex-1 overflow-auto bg-background outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
        tabIndex={0}
        aria-label="Markdown preview"
        data-testid="markdown-page"
        onScroll={(event) => { if (key !== null && restored.current === key) scrolls.set(key, event.currentTarget.scrollTop) }}
      >
        {chosen === null && (
          <div className={EMPTY} data-testid="markdown-empty">
            {list.loaded ? <>No Markdown file in this folder yet. A <b className={BOLD}>.md</b> file the agent writes shows here, and a <b className={BOLD}>.md</b> path in the conversation opens here.</> : 'Looking for Markdown files'}
          </div>
        )}
        {chosen !== null && error !== null && (
          <Alert variant="destructive" className="m-2 w-auto px-2.5 py-2 text-xs/[18px] [overflow-wrap:anywhere]" data-testid="markdown-problem">
            {text === null ? `${chosen} could not be shown: ${error}` : `${chosen} could not be read just now: ${error}. Showing the last version.`}
          </Alert>
        )}
        {chosen !== null && text === null && error === null && <div className={EMPTY}>Loading {chosen}</div>}
        {text !== null && (
          <div className="mx-auto max-w-190 px-5 pt-2 pb-10">
            <div ref={doc} className={cx(markdownStyles['md'], styles['doc'], 'math-scope')} data-slot="markdown" data-testid="markdown-doc" onClick={activate} onKeyDown={(event) => { if (event.key === 'Enter') activate(event) }}>
              {blocks.map((source, index) => <Block key={index} source={source} math={math} context={context} />)}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
