import { useMemo } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import { renderMarkdown } from '../conversation/markdown.ts'
import { useMathRender } from '../math/useMath.ts'
import { useWritingUi } from '../state/writing.tsx'
import styles from './Markdown.module.css'

export const PDF_PATH_ATTRIBUTE = 'data-pdf'
const LOCAL_PDF_LINK = /^(?![a-z][a-z0-9+.-]*:|\/\/)[^?#]*\.pdf$/i

export function Markdown({ text, streaming, anchor }: { text: string; streaming: boolean; anchor?: string }) {
  const math = useMathRender(text)
  const { openPdf } = useWritingUi()
  const html = useMemo(() => renderMarkdown(text, streaming, math), [text, streaming, math])
  const open = (event: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Element)) return
    const code = event.target.closest(`[${PDF_PATH_ATTRIBUTE}]`)?.getAttribute(PDF_PATH_ATTRIBUTE)
    const href = event.target.closest('a')?.getAttribute('href')
    const path = code ?? (href !== null && href !== undefined && LOCAL_PDF_LINK.test(href) ? decodeURI(href) : null)
    if (path === null) return
    event.preventDefault()
    openPdf(path)
  }
  return (
    <div
      className={styles['md']}
      data-testid="assistant-text"
      data-anchor={anchor}
      onClick={open}
      onKeyDown={(event) => { if (event.key === 'Enter') open(event) }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
