import { FilePenLine } from 'lucide-react'
import type { FileDiff } from '../conversation/derive.ts'
import { CodeBlock, CodeBlockContent, CodeBlockHeader, CodeBlockLine, CodeBlockTitle } from './ui/code-block.tsx'

const ADDED = 'bg-(--diff-add) text-(--diff-add-text) after:text-(--diff-add-text)'
const REMOVED = 'bg-(--diff-del) text-(--diff-del-text) after:text-(--diff-del-text)'

export function DiffLines({ diff, limit }: { diff: FileDiff; limit?: number }) {
  const shown = limit === undefined ? diff.lines : diff.lines.slice(0, limit)
  return (
    <>
      {shown.map((line, index) => (
        <CodeBlockLine key={`${line.kind}-${String(line.line)}-${String(index)}`} variant={line.kind === 'add' ? 'added' : 'removed'} className={line.kind === 'add' ? ADDED : REMOVED} data-kind={line.kind}>
          <span className="mr-3 inline-block min-w-8 text-right text-muted-foreground select-none">{line.line}</span>
          {line.text}
        </CodeBlockLine>
      ))}
      {shown.length < diff.lines.length && <CodeBlockLine className="text-muted-foreground">{`⋯ ${String(diff.lines.length - shown.length)} more lines`}</CodeBlockLine>}
    </>
  )
}

export function DiffCard({ diff }: { diff: FileDiff }) {
  return (
    <CodeBlock size="sm" data-testid="diff-card">
      <CodeBlockHeader>
        <CodeBlockTitle className="flex items-center font-mono">
          <FilePenLine />
          <span className="truncate">{diff.path}</span>
        </CodeBlockTitle>
        <span className="ml-auto flex-none font-mono text-[11px] text-(--diff-add-text)">{`+${String(diff.added)}`}</span>
        <span className="flex-none font-mono text-[11px] text-(--diff-del-text)">{`−${String(diff.removed)}`}</span>
      </CodeBlockHeader>
      <CodeBlockContent className="max-h-80 pb-2">
        <DiffLines diff={diff} />
      </CodeBlockContent>
    </CodeBlock>
  )
}
