import { X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { messageOf } from '@mishu/protocol'
import type { SourcePeek as Peek } from '@mishu/protocol'
import { useApi } from '../state/api-context.tsx'
import { useHeightPane } from '../state/usePane.ts'
import { useWritingUi } from '../state/writing.tsx'
import { IconButton } from './IconButton.tsx'
import { ResizeHandle } from './ResizeHandle.tsx'
import styles from './PdfPanel.module.css'

export interface SourceTarget {
  readonly path: string
  readonly line: number
}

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
      <div className={styles['hit']}>
        <code className={styles['grow']} data-testid="source-reference">{referenceOf(target)}</code>
        <button type="button" className={styles['btn']} data-testid="quote-reference" onClick={() => { quote(`${referenceOf(target)} `) }}>Send to composer</button>
        <IconButton icon={X} label="Close source" size="sm" onClick={onClose} />
      </div>
      {error !== null && <div className={styles['empty']} role="alert">{error}</div>}
      {peek !== null && (
        <pre ref={box} className={styles['peek']}>
          {peek.lines.map((text, index) => {
            const number = peek.first + index
            return (
              <span key={number} className={number === peek.line ? styles['mark'] : undefined} data-line={number} {...(number === peek.line ? { 'data-marked': '' } : {})}>
                <span className={styles['num']}>{number}</span>
                {text}
              </span>
            )
          })}
        </pre>
      )}
    </div>
  )
}
