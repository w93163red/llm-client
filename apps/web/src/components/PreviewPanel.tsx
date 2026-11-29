import { useEffect, useState } from 'react'
import { messageOf } from '@mishu/protocol'
import type { SourcePeek } from '@mishu/protocol'
import { useApi } from '../state/api-context.tsx'
import { useWritingUi } from '../state/writing.tsx'
import type { PreviewMode } from '../state/writing.tsx'
import { LatexPanel } from './LatexPanel.tsx'
import { MarkdownPanel } from './MarkdownPanel.tsx'
import { PdfPanel } from './PdfPanel.tsx'
import styles from './PreviewPanel.module.css'

const FORMATS = {
  pdf: 'PDF',
  latex: 'LaTeX',
  markdown: 'Markdown',
  source: 'Source',
} satisfies Record<PreviewMode, string>

function SourceExcerpt({ sessionId, path }: { sessionId: string; path: string }) {
  const api = useApi()
  const [excerpt, setExcerpt] = useState<SourcePeek | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    api.writing.source(sessionId, path, 1).then(
      (loaded) => { if (live) setExcerpt(loaded) },
      (failure: unknown) => { if (live) setError(messageOf(failure)) },
    )
    return () => { live = false }
  }, [api, sessionId, path])

  return (
    <div className={styles['source']} data-testid="preview-excerpt">
      <div className={styles['sourceHeading']}>
        <code>{path}</code>
        <span>Source excerpt</span>
      </div>
      {error !== null && <div className={styles['notice']} role="alert">{error}</div>}
      {error === null && excerpt === null && <div className={styles['notice']} role="status">Loading source…</div>}
      {excerpt !== null && <pre className={styles['excerpt']}>{excerpt.lines.join('\n')}</pre>}
    </div>
  )
}

export function PreviewPanel({ sessionId }: { sessionId: string }) {
  const { pdf, previewMode, previewSource, writingAvailable, selectPreview } = useWritingUi()

  if (!writingAvailable) {
    return pdf?.kind === 'upload' && previewMode === 'pdf'
      ? <PdfPanel sessionId={sessionId} />
      : <div className={styles['notice']}>Enable Writing in Plugins to preview files in the session folder.</div>
  }

  const modes: PreviewMode[] = ['pdf', 'latex', 'markdown']
  if (previewSource !== null) modes.push('source')

  return (
    <div className={styles['root']} data-testid="preview-panel">
      <div className={styles['bar']}>
        <select className={styles['format']} aria-label="Preview format" data-testid="preview-format" value={previewMode} onChange={(event) => {
          const selected = modes.find((mode) => mode === event.target.value)
          if (selected !== undefined) selectPreview(selected)
        }}>
          {modes.map((mode) => <option key={mode} value={mode}>{FORMATS[mode]}</option>)}
        </select>
      </div>
      {previewMode === 'pdf' && <PdfPanel sessionId={sessionId} />}
      {previewMode === 'latex' && <LatexPanel sessionId={sessionId} />}
      {previewMode === 'markdown' && <MarkdownPanel sessionId={sessionId} />}
      {previewMode === 'source' && previewSource !== null && <SourceExcerpt key={previewSource} sessionId={sessionId} path={previewSource} />}
    </div>
  )
}
