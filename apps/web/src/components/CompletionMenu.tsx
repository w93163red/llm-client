import { FileText } from 'lucide-react'
import { useLayoutEffect, useRef } from 'react'
import { COMPLETION_PREFIX } from '../composer/completion.ts'
import { basename } from '../lib/format.ts'
import { cn } from '../lib/utils.ts'
import type { ComposerInput } from '../composer/useComposerInput.ts'
import { Command, CommandItem, CommandList } from './ui/command.tsx'

type Menu = NonNullable<ComposerInput['menu']>

export interface CompletionWiring {
  readonly controls: string | undefined
  readonly active: string | undefined
}

function folderOf(path: string): string {
  const cut = path.lastIndexOf('/')
  return cut < 0 ? '' : path.slice(0, cut)
}

const ABOVE = 'absolute inset-x-0 bottom-[calc(100%+8px)] z-5 data-[opens=below]:top-[calc(100%+8px)] data-[opens=below]:bottom-auto'

const key = (menu: Menu, index: number): string => {
  const { content } = menu
  return content.kind === 'mention' ? `file:${content.rows[index] ?? ''}` : `${content.kind}:${content.rows[index]?.name ?? ''}`
}

export function CompletionMenu({ menu, opens, onWire }: { menu: Menu; opens: 'above' | 'below'; onWire: (wiring: CompletionWiring) => void }) {
  const list = useRef<HTMLDivElement>(null)
  const { content } = menu
  const keys = content.rows.map((_, index) => key(menu, index))

  useLayoutEffect(() => {
    const row = list.current?.querySelector(`[role="option"][data-value="${CSS.escape(keys[menu.active] ?? '')}"]`)
    onWire({ controls: list.current?.id, active: row?.id })
  }, [menu.active, content, onWire, keys])

  return (
    <Command
      shouldFilter={false}
      label={{ command: 'Commands', skill: 'Skills', mention: 'Files' }[content.kind]}
      value={keys[menu.active] ?? ''}
      onValueChange={(value) => {
        const index = keys.indexOf(value)
        if (index >= 0 && index !== menu.active) menu.hover(index)
      }}
      className={cn(ABOVE, 'h-auto max-h-[40vh] rounded-2xl p-1.5 text-[13px] shadow-lg ring-1 ring-foreground/5 dark:ring-foreground/10')}
      data-opens={opens}
    >
      <CommandList
        ref={list}
        label={{ command: 'Commands', skill: 'Skills', mention: 'Files' }[content.kind]}
        className="max-h-[calc(40vh-12px)]"
        data-testid="completion-menu"
        data-kind={content.kind}
        data-opens={opens}
      >
        {content.kind !== 'mention'
          ? content.rows.map((command, index) => (
              <CommandItem
                key={command.name}
                value={keys[index] ?? ''}
                className="min-h-8 gap-2 rounded-xl px-2 py-1"
                data-testid="completion-option"
                onMouseDown={(event) => { event.preventDefault() }}
                onSelect={() => { menu.pick(index) }}
              >
                <span className="max-w-[60%] flex-none truncate font-medium">{`${COMPLETION_PREFIX[content.kind]}${command.name}`}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{command.description}</span>
                {command.hint !== undefined && <span className="max-w-[40%] flex-none truncate text-xs text-muted-foreground/70">{command.hint}</span>}
              </CommandItem>
            ))
          : content.rows.map((path, index) => (
              <CommandItem
                key={path}
                value={keys[index] ?? ''}
                title={path}
                className="min-h-8 gap-2 rounded-xl px-2 py-1"
                data-testid="completion-option"
                onMouseDown={(event) => { event.preventDefault() }}
                onSelect={() => { menu.pick(index) }}
              >
                <FileText className="size-[15px] flex-none text-muted-foreground" />
                <span className="flex-none font-medium">{basename(path)}</span>
                <span className="min-w-0 flex-1 truncate text-left text-xs text-muted-foreground/70 [direction:rtl]"><bdi>{folderOf(path)}</bdi></span>
              </CommandItem>
            ))}
      </CommandList>
    </Command>
  )
}

export function CompletionNote({ text, opens }: { text: string; opens: 'above' | 'below' }) {
  return (
    <div className={cn(ABOVE, 'rounded-2xl bg-popover px-3.5 py-2 text-[13px] text-muted-foreground shadow-lg ring-1 ring-foreground/5 dark:ring-foreground/10')} role="status" data-testid="completion-note" data-opens={opens}>
      {text}
    </div>
  )
}
