import { X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { messageOf } from '@mishu/protocol'
import type { SourcePeek as Peek } from '@mishu/protocol'
import { useApi } from '../state/api-context.tsx'
import { useHeightPane } from '../state/usePane.ts'
import { useWritingUi } from '../state/writing.tsx'
import { IconButton } from './IconButton.tsx'
import { ResizeHandle } from './ResizeHandle.tsx'
import { Button } from './ui/button.tsx'
import { CodeBlock, CodeBlockContent, CodeBlockLine } from './ui/code-block.tsx'
import styles from './PdfPanel.module.css'

export interface SourceTarget {
  readonly path: string
  readonly line: number
}

export const REFERENCE_BAR = 'flex flex-none items-center gap-1.5 border-t bg-card px-2 py-1.5 text-xs/[18px] text-muted-foreground'

export const referenceOf = ({ path, line }: SourceTarget): string => `${path}:${String(line)}`

export function SourcePeek({ sessionId, target, onClose }: { sessionId: string; target: SourceTarget; onClose: () => void }) {
  const api = useApi()
  const { quote } = useWritingUi()
  const [peek, setPeek] = useState<Peek | null>(null)
  const [error, setError] = useState<string | null>(null)
  const box = useRef<HTMLPreElement>(null)
  const block = useRef<HTMLDivElement>(null)
  const pane = useHeightPane('peek', block)

  useEffect(() => {
    let live = true
    setPeek(null)
    setError(null)
    api.writing.source(sessionId, target.path, target.line).then(
      (loaded) => { if (live) setPeek(loaded) },
      (failure: unknown) => { if (live) setError(messageOf(failure)) },
    )
    return () => { live = false }
  }, [api, sessionId, target.path, target.line])

  useEffect(() => {
    const pre = box.current
    const mark = pre?.querySelector<HTMLElement>('[data-marked]')
    if (pre && mark) pre.scrollTop = Math.max(0, mark.offsetTop - pre.clientHeight / 2 + mark.offsetHeight / 2)
  }, [peek])

  return (
    <div ref={block} className={styles['source']} data-sized={pane.height === 'auto' ? undefined : ''} style={pane.height === 'auto' ? undefined : { height: pane.height }} data-testid="source-peek">
      <ResizeHandle {...pane.handle} label="Resize source preview" />
      <div className={REFERENCE_BAR}>
        <code className="min-w-0 flex-1 truncate font-mono text-xs/[18px] text-foreground" data-testid="source-reference">{referenceOf(target)}</code>
        <Button variant="secondary" size="xs" className="rounded-(--r-xs) font-normal" data-testid="quote-reference" onClick={() => { quote(`${referenceOf(target)} `) }}>Send to composer</Button>
        <IconButton icon={X} label="Close source" size="sm" onClick={onClose} />
      </div>
      {error !== null && <div className="px-5 py-6 text-[13px]/5 text-muted-foreground" role="alert">{error}</div>}
      {peek !== null && (
        <CodeBlock size="sm" className={`${styles['peek'] ?? ''} rounded-none border-t bg-background ring-0`}>
          <CodeBlockContent ref={box} className="relative py-1.5 text-[11px]/4">
            {peek.lines.map((text, index) => {
              const number = peek.first + index
              const marked = number === peek.line
              return (
                <CodeBlockLine key={number} variant={marked ? 'highlighted' : 'default'} className={marked ? 'bg-(--warn-tertiary) shadow-[inset_2px_0_0_var(--warn)]' : undefined} data-line={number} {...(marked ? { 'data-marked': '' } : {})}>
                  <span className="mr-2 inline-block w-[34px] text-right text-muted-foreground/80 select-none">{number}</span>
                  {text}
                </CodeBlockLine>
              )
            })}
          </CodeBlockContent>
        </CodeBlock>
      )}
    </div>
  )
}
