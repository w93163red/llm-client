import { useCallback, useMemo } from 'react'
import type { MarkdownComponentProps } from '@a2ui/react'
import { renderMarkdown } from '../conversation/markdown.ts'
import styles from './UiSurface.module.css'

export function SurfaceMarkdown({ markdown }: MarkdownComponentProps) {
  const html = useMemo(() => renderMarkdown(markdown, false), [markdown])
  const openLinksInNewTab = useCallback((element: HTMLDivElement | null) => {
    for (const link of element?.querySelectorAll('a') ?? []) {
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
    }
  }, [html])
  return <div ref={openLinksInNewTab} className={styles['markdown']} data-slot="markdown" dangerouslySetInnerHTML={{ __html: html }} />
}
