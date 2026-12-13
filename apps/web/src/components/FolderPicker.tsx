import { Check, ChevronDown, Folder, FolderSearch } from 'lucide-react'
import { useState } from 'react'
import type { Api } from '../api/client.ts'
import { cn } from '../lib/utils.ts'
import { basename } from '../lib/format.ts'
import { cwdProblem } from '../sessions/newSession.ts'
import { FolderBrowser } from './FolderBrowser.tsx'
import { SettingsPopover } from './SettingsPopover.tsx'
import { InputGroup, InputGroupAddon, InputGroupInput } from './ui/input-group.tsx'
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from './ui/item.tsx'

export interface FolderPickerProps {
  api: Api
  cwd: string
  recents: readonly string[]
  disabled: boolean
  onChange: (cwd: string) => void
}

const ROW = 'min-h-8 w-full flex-nowrap gap-2 rounded-xl border-transparent px-2.5 py-1 text-left text-[13px] hover:bg-muted focus-visible:bg-muted disabled:pointer-events-none disabled:opacity-60'

function recentLabels(paths: readonly string[]): string[] {
  const names = paths.map(basename)
  return paths.map((path, index) => (names.filter((name) => name === names[index]).length > 1 ? path.split('/').filter((part) => part !== '').slice(-2).join('/') : (names[index] ?? path)))
}

export function FolderPicker({ api, cwd, recents, disabled, onChange }: FolderPickerProps) {
  const [browsing, setBrowsing] = useState(false)
  const [choosing, setChoosing] = useState(false)

  const browse = async () => {
    setChoosing(true)
    try {
      const choice = await api.pickFolder(cwd.trim().startsWith('/') ? cwd.trim() : undefined)
      if (choice.kind === 'chosen') onChange(choice.path)
      else if (choice.kind === 'unavailable') setBrowsing(true)
    } finally {
      setChoosing(false)
    }
  }

  const current = cwd.trim()
  const problem = current === '' ? null : cwdProblem(current)
  const labels = recentLabels(recents)
  const shown = current === '' ? 'Choose folder' : (labels[recents.indexOf(current)] ?? basename(current))

  return (
    <>
      <SettingsPopover
        trigger={
          <>
            <Folder className={cn('size-3.5 flex-none', problem !== null && 'text-destructive')} />
            <span className={cn('max-w-50 truncate', problem !== null && 'text-destructive')} data-testid="folder-name" data-problem={problem !== null ? '' : undefined}>{shown}</span>
            <ChevronDown className="size-3 flex-none text-muted-foreground/70" />
          </>
        }
        triggerTestId="folder-trigger"
        triggerLabel={current === '' ? 'Choose folder' : `Folder: ${current}`}
        triggerTitle={current === '' ? 'Choose the folder the agent works in' : [current, problem].filter((part) => part !== null).join('\n')}
        popoverTestId="folder-popover"
        popoverLabel="Folder"
        placement="composer"
        disabled={disabled}
      >
        {(nav) => (
          <>
            <label className="flex flex-col gap-1 px-1 pt-1 pb-1.5">
              <span className="px-1.5 text-xs/[17px] font-medium text-muted-foreground">Folder path</span>
              <InputGroup className="h-8 rounded-xl">
                <InputGroupAddon className="pl-2.5"><Folder /></InputGroupAddon>
                <InputGroupInput
                  className="font-mono text-[13px]/5 md:text-[13px]/5"
                  placeholder="/absolute/path/to/your/project"
                  spellCheck={false}
                  value={cwd}
                  data-nav=""
                  data-autofocus=""
                  data-testid="folder-path-input"
                  onChange={(event) => { onChange(event.target.value) }}
                  onKeyDown={(event) => { if (event.key === 'Enter') nav.close() }}
                />
              </InputGroup>
            </label>
            {recents.length > 0 && (
              <>
                <div className="px-2.5 pt-1.5 pb-0.5 text-xs/[17px] font-medium text-muted-foreground">Recent</div>
                <div role="menu" aria-label="Recent folders" className="flex flex-col gap-0.5" data-testid="recent-folders">
                  {recents.map((path, index) => (
                    <Item
                      key={path}
                      size="xs"
                      className={ROW}
                      render={
                        <button
                          type="button"
                          role="menuitemradio"
                          aria-checked={path === current}
                          title={path}
                          data-nav=""
                          data-testid="recent-folder"
                          onClick={() => { onChange(path); nav.close() }}
                        />
                      }
                    >
                      <ItemContent className="min-w-0">
                        <ItemTitle className="block max-w-full truncate" data-testid="recent-folder-name">{labels[index]}</ItemTitle>
                        <ItemDescription className="truncate text-xs/[17px] text-muted-foreground/70" data-testid="recent-folder-path">{path}</ItemDescription>
                      </ItemContent>
                      {path === current && <Check className="size-3.5 flex-none text-foreground" />}
                    </Item>
                  ))}
                </div>
              </>
            )}
            <Item
              size="xs"
              className={cn(ROW, 'mt-0.5 text-muted-foreground')}
              render={<button type="button" data-nav="" data-testid="folder-browse" disabled={choosing} onClick={() => { nav.close(); void browse() }} />}
            >
              <ItemMedia variant="icon"><FolderSearch /></ItemMedia>
              <ItemContent><ItemTitle>Browse…</ItemTitle></ItemContent>
            </Item>
          </>
        )}
      </SettingsPopover>
      {browsing && <FolderBrowser api={api} onChoose={(path) => { setBrowsing(false); onChange(path) }} onCancel={() => { setBrowsing(false) }} />}
    </>
  )
}
