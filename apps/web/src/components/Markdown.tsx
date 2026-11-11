import { useMemo } from 'react'
import { renderMarkdown } from '../conversation/markdown.ts'
import styles from './Markdown.module.css'

export function Markdown({ text, streaming }: { text: string; streaming: boolean }) {
  const html = useMemo(() => renderMarkdown(text, streaming), [text, streaming])
  return <div className={styles['md']} data-testid="assistant-text" dangerouslySetInnerHTML={{ __html: html }} />
}
