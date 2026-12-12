import { useCallback, useState } from 'react'
import type { ComposerInput } from '../composer/useComposerInput.ts'
import { cn } from '../lib/utils.ts'
import { CompletionMenu, CompletionNote } from './CompletionMenu.tsx'
import type { CompletionWiring } from './CompletionMenu.tsx'
import { InputGroupTextarea } from './ui/input-group.tsx'

export interface ComposerFieldProps {
  input: ComposerInput
  placeholder: string
  rows: number
  opens?: 'above' | 'below'
}

const TEXT = 'min-h-9 max-h-50 pt-1.5 pr-2 pb-0 pl-4.5 text-sm md:text-sm leading-6'
const NO_WIRING: CompletionWiring = { controls: undefined, active: undefined }

export function ComposerField({ input, placeholder, rows, opens = 'above' }: ComposerFieldProps) {
  const { textarea, menu, note, ghost } = input
  const [wiring, setWiring] = useState(NO_WIRING)
  const wire = useCallback((next: CompletionWiring) => {
    setWiring((current) => (current.controls === next.controls && current.active === next.active ? current : next))
  }, [])
  const wired = menu === null ? NO_WIRING : wiring
  return (
    <>
      <div className="relative flex flex-col">
        <InputGroupTextarea
          className={TEXT}
          aria-label="Message"
          placeholder={placeholder}
          rows={rows}
          {...textarea}
          aria-controls={menu === null ? undefined : wired.controls}
          aria-activedescendant={menu === null ? undefined : wired.active}
        />
        {ghost !== null && (
          <div className={cn(TEXT, 'pointer-events-none absolute inset-0 overflow-hidden break-words whitespace-pre-wrap text-muted-foreground/60 select-none')} aria-hidden="true" data-testid="completion-ghost">
            <span className="invisible">{textarea.value}</span>
            {ghost}
          </div>
        )}
      </div>
      {menu !== null && <CompletionMenu menu={menu} opens={opens} onWire={wire} />}
      {note !== null && <CompletionNote text={note} opens={opens} />}
    </>
  )
}
