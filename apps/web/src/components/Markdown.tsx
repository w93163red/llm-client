import { useMemo } from 'react'
import { renderMarkdown } from '../conversation/markdown.ts'
import styles from './Markdown.module.css'

export function Markdown({ text, streaming, anchor }: { text: string; streaming: boolean; anchor?: string }) {
  const html = useMemo(() => renderMarkdown(text, streaming), [text, streaming])
  return <div className={styles['md']} data-testid="assistant-text" data-anchor={anchor} dangerouslySetInnerHTML={{ __html: html }} />
}
