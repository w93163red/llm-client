import { Brain } from 'lucide-react'
import type { ReasoningItem } from '../conversation/items.ts'
import { useOpenState } from '../state/disclosure.tsx'
import { findMath } from '../math/find.ts'
import { Disclosure } from './Disclosure.tsx'
import { MathText } from './MathText.tsx'

const SUMMARY_CHARS = 140

function summarize(flat: string): string {
  if (flat.length <= SUMMARY_CHARS) return flat
  const cut = findMath(flat).find((piece) => piece.start < SUMMARY_CHARS && piece.end > SUMMARY_CHARS)?.start ?? SUMMARY_CHARS
  return `${flat.slice(0, cut)}…`
}

export function ReasoningRow({ reasoning }: { reasoning: ReasoningItem }) {
  const { messageId, text, streaming } = reasoning
  const [open, setOpen] = useOpenState(`reasoning:${messageId}`, false)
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
      <pre className="math-scope m-0 max-h-60 overflow-auto font-sans text-[13px] leading-5 whitespace-pre-wrap text-muted-foreground"><MathText text={text} streaming={streaming} /></pre>
    </Disclosure>
  )
}
