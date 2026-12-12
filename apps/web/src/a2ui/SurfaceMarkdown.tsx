import { useCallback, useMemo } from 'react'
import type { MarkdownComponentProps } from '@a2ui/react'
import { renderMarkdown } from '../conversation/markdown.ts'
import { cx } from '../lib/cx.ts'
import markdownStyles from '../components/Markdown.module.css'
import styles from './UiSurface.module.css'

export function SurfaceMarkdown({ markdown }: MarkdownComponentProps) {
  const html = useMemo(() => renderMarkdown(markdown, false), [markdown])
  const openLinksInNewTab = useCallback((element: HTMLDivElement | null) => {
    for (const link of element?.querySelectorAll('a') ?? []) {
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
    }
  }, [html])
  return <div ref={openLinksInNewTab} data-slot="markdown" className={cx(markdownStyles['md'], styles['markdown'])} dangerouslySetInnerHTML={{ __html: html }} />
}
