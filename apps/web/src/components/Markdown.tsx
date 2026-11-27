import { memo, useMemo } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import { renderMarkdown, splitBlocks } from '../conversation/markdown.ts'
import { cx } from '../lib/cx.ts'
import { linkOf, mathOf } from '../menu/targets.ts'
import { useMathRender } from '../math/useMath.ts'
import type { RetryPoint } from '../sessions/branches.ts'
import { useSurfaceMenus } from '../state/session-menus.tsx'
import type { MathRender } from '../math/render.ts'
import { useWritingUi } from '../state/writing.tsx'
import styles from './Markdown.module.css'

export const PDF_PATH_ATTRIBUTE = 'data-pdf'
export const MARKDOWN_PATH_ATTRIBUTE = 'data-md'
const LOCAL_PDF_LINK = /^(?![a-z][a-z0-9+.-]*:|\/\/)[^?#]*\.pdf$/i
const LOCAL_MARKDOWN_LINK = /^(?![a-z][a-z0-9+.-]*:|\/\/)[^?#]*\.(?:md|markdown)$/i

const Block = memo(function Block({ source, streaming, math }: { source: string; streaming: boolean; math: MathRender | null }) {
  const html = useMemo(() => renderMarkdown(source, streaming, math), [source, streaming, math])
  return <div className={styles['block']} dangerouslySetInnerHTML={{ __html: html }} />
})

export function Markdown({ text, streaming, anchor, retry }: { text: string; streaming: boolean; anchor?: string; retry?: RetryPoint | null }) {
  const math = useMathRender(text)
  const { openPdf, openMarkdown } = useWritingUi()
  const { onMessage } = useSurfaceMenus()
  const blocks = useMemo(() => splitBlocks(text), [text])
  const open = (event: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Element)) return
    const code = event.target.closest(`[${PDF_PATH_ATTRIBUTE}]`)?.getAttribute(PDF_PATH_ATTRIBUTE)
    const href = event.target.closest('a')?.getAttribute('href')
    const path = code ?? (href !== null && href !== undefined && LOCAL_PDF_LINK.test(href) ? decodeURI(href) : null)
    const markdownCode = event.target.closest(`[${MARKDOWN_PATH_ATTRIBUTE}]`)?.getAttribute(MARKDOWN_PATH_ATTRIBUTE)
    const markdown = markdownCode ?? (href !== null && href !== undefined && LOCAL_MARKDOWN_LINK.test(href) ? decodeURI(href) : null)
    if (path === null && markdown === null) return
    event.preventDefault()
    if (path !== null) openPdf(path)
    else if (markdown !== null) openMarkdown(markdown)
  }
  return (
    <div
      className={cx(styles['md'], 'math-scope')}
      data-testid="assistant-text"
      data-anchor={anchor}
      onClick={open}
      onKeyDown={(event) => { if (event.key === 'Enter') open(event) }}
      onContextMenu={(event) => { onMessage(event, { kind: 'assistant', text, math: mathOf(event.target), link: linkOf(event.target), ...(retry === undefined ? {} : { retry }) }) }}
    >
      {blocks.map((source, index) => (
        <Block key={index} source={source} streaming={streaming && index === blocks.length - 1} math={math} />
      ))}
    </div>
  )
}
