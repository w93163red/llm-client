import { Brain } from 'lucide-react'
import { cx } from '../lib/cx.ts'
import { useOpenState } from '../state/disclosure.tsx'
import { findMath } from '../math/find.ts'
import { Disclosure } from './Disclosure.tsx'
import { MathText } from './MathText.tsx'
import styles from './ToolRow.module.css'

const SUMMARY_CHARS = 140

function summarize(flat: string): string {
  if (flat.length <= SUMMARY_CHARS) return flat
  const cut = findMath(flat).find((piece) => piece.start < SUMMARY_CHARS && piece.end > SUMMARY_CHARS)?.start ?? SUMMARY_CHARS
  return `${flat.slice(0, cut)}…`
}

export function ReasoningRow({ id, text, streaming }: { id: string; text: string; streaming: boolean }) {
  const [open, setOpen] = useOpenState(`reasoning:${id}`, false)
  const flat = text.replace(/\s+/g, ' ').trim()
  return (
    <Disclosure
      testId="reasoning-row"
      icon={Brain}
      title={streaming ? 'Thinking' : 'Thought'}
      summary={<MathText text={summarize(flat)} streaming={streaming} inline />}
      open={open}
      onToggle={() => { setOpen(!open) }}
      tone={streaming ? 'running' : undefined}
      expandable={flat.length > SUMMARY_CHARS}
    >
      <pre className={cx(styles['output'], 'math-scope')}><MathText text={text} streaming={streaming} /></pre>
    </Disclosure>
  )
}
