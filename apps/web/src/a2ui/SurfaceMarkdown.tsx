import { useMemo } from 'react'
import type { MarkdownComponentProps } from '@a2ui/react'
import { renderMarkdown } from '../conversation/markdown.ts'
import { cx } from '../lib/cx.ts'
import markdownStyles from '../components/Markdown.module.css'
import styles from './UiSurface.module.css'

const LINK_OPENING = '<a href='

export function SurfaceMarkdown({ markdown }: MarkdownComponentProps) {
  const html = useMemo(() => renderMarkdown(markdown, false).replaceAll(LINK_OPENING, `<a target="_blank" rel="noopener noreferrer" href=`), [markdown])
  return <div className={cx(markdownStyles['md'], styles['markdown'])} dangerouslySetInnerHTML={{ __html: html }} />
}
