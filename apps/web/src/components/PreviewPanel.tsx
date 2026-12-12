import { useEffect, useState } from 'react'
import { messageOf } from '@mishu/protocol'
import type { SourcePeek } from '@mishu/protocol'
import { useApi } from '../state/api-context.tsx'
import { useWritingUi } from '../state/writing.tsx'
import type { PreviewMode } from '../state/writing.tsx'
import { LatexPanel } from './LatexPanel.tsx'
import { MarkdownPanel } from './MarkdownPanel.tsx'
import { PdfPanel } from './PdfPanel.tsx'
import { CodeBlock, CodeBlockContent, CodeBlockHeader, CodeBlockTitle } from './ui/code-block.tsx'
import { ToggleGroup, ToggleGroupItem } from './ui/toggle-group.tsx'

const NOTICE = 'p-3 text-[13px]/5 [overflow-wrap:anywhere] text-muted-foreground'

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
    <div className="min-h-0 flex-1 overflow-auto p-3" data-testid="preview-excerpt">
      {error !== null && <div className={NOTICE} role="alert">{error}</div>}
      {error === null && excerpt === null && <div className={NOTICE} role="status">Loading source…</div>}
      {excerpt !== null && (
        <CodeBlock size="sm">
          <CodeBlockHeader className="flex-col items-start gap-1">
            <CodeBlockTitle className="font-mono text-[13px]/5 [overflow-wrap:anywhere] whitespace-normal!">{path}</CodeBlockTitle>
            <span className="text-xs">Source excerpt</span>
          </CodeBlockHeader>
          <CodeBlockContent className="text-xs/[19px]">{excerpt.lines.join('\n')}</CodeBlockContent>
        </CodeBlock>
      )}
    </div>
  )
}

export function PreviewPanel({ sessionId }: { sessionId: string }) {
  const { pdf, previewMode, previewSource, writingAvailable, selectPreview } = useWritingUi()

  if (!writingAvailable) {
    return pdf?.kind === 'upload' && previewMode === 'pdf'
      ? <PdfPanel sessionId={sessionId} />
      : <div className={NOTICE}>Enable Writing in Plugins to preview files in the session folder.</div>
  }

  const modes: PreviewMode[] = ['pdf', 'latex', 'markdown']
  if (previewSource !== null) modes.push('source')

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="preview-panel">
      <div className="flex flex-none justify-end border-b px-2 py-1.5">
        <ToggleGroup
          variant="outline"
          size="sm"
          spacing={0}
          aria-label="Preview format"
          data-testid="preview-format"
          value={[previewMode]}
          onValueChange={([next]) => {
            const selected = modes.find((mode) => mode === next)
            if (selected !== undefined) selectPreview(selected)
          }}
        >
          {modes.map((mode) => <ToggleGroupItem key={mode} value={mode} className="text-[13px]" data-testid={`preview-format-${mode}`}>{FORMATS[mode]}</ToggleGroupItem>)}
        </ToggleGroup>
      </div>
      {previewMode === 'pdf' && <PdfPanel sessionId={sessionId} />}
      {previewMode === 'latex' && <LatexPanel sessionId={sessionId} />}
      {previewMode === 'markdown' && <MarkdownPanel sessionId={sessionId} />}
      {previewMode === 'source' && previewSource !== null && <SourceExcerpt key={previewSource} sessionId={sessionId} path={previewSource} />}
    </div>
  )
}
