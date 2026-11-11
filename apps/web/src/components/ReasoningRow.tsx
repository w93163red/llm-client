import { Brain } from 'lucide-react'
import { useState } from 'react'
import { Disclosure } from './Disclosure.tsx'
import styles from './ToolRow.module.css'

const SUMMARY_CHARS = 140

export function ReasoningRow({ text, streaming }: { text: string; streaming: boolean }) {
  const [open, setOpen] = useState(false)
  const flat = text.replace(/\s+/g, ' ').trim()
  return (
    <Disclosure
      testId="reasoning-row"
      icon={Brain}
      title={streaming ? 'Thinking' : 'Thought'}
      summary={flat.length > SUMMARY_CHARS ? `${flat.slice(0, SUMMARY_CHARS)}…` : flat}
      open={open}
      onToggle={() => { setOpen(!open) }}
      tone={streaming ? 'running' : undefined}
      expandable={flat.length > SUMMARY_CHARS}
    >
      <pre className={styles['output']}>{text}</pre>
    </Disclosure>
  )
}
