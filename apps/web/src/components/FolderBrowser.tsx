import { ArrowUp, ChevronRight, Folder, House } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { FolderListing } from '@mishu/protocol'
import type { Api } from '../api/client.ts'
import { Dialog } from './Dialog.tsx'
import { Button } from './ui/button.tsx'
import { DialogFooter } from './ui/dialog.tsx'
import { Item, ItemContent, ItemMedia, ItemTitle } from './ui/item.tsx'
import { Label } from './ui/label.tsx'
import { Switch } from './ui/switch.tsx'

export interface FolderBrowserProps {
  api: Api
  onChoose: (path: string) => void
  onCancel: () => void
}

type View =
  | { readonly state: 'loading'; readonly previous: FolderListing | null }
  | { readonly state: 'ready'; readonly listing: FolderListing }
  | { readonly state: 'failed'; readonly message: string; readonly previous: FolderListing | null }

export function FolderBrowser({ api, onChoose, onCancel }: FolderBrowserProps) {
  const [view, setView] = useState<View>({ state: 'loading', previous: null })
  const [showHidden, setShowHidden] = useState(false)
  const latest = useRef(0)

  const shown = view.state === 'ready' ? view.listing : view.previous

  const open = (path: string | undefined, hidden: boolean) => {
    const ticket = ++latest.current
    setView((current) => ({ state: 'loading', previous: current.state === 'ready' ? current.listing : current.previous }))
    api.listFolders(path, hidden).then(
      (listing) => { if (ticket === latest.current) setView({ state: 'ready', listing }) },
      (error: unknown) => {
        if (ticket !== latest.current) return
        const message = error instanceof Error ? error.message : 'The folder could not be listed.'
        setView((current) => ({ state: 'failed', message, previous: current.state === 'ready' ? current.listing : current.previous }))
      },
    )
  }

  useEffect(() => {
    const before = document.activeElement
    open(undefined, false)
    return () => {
      latest.current++
      if (before instanceof HTMLElement) before.focus()
    }
  }, [])

  const toggleHidden = (hidden: boolean) => {
    setShowHidden(hidden)
    open(shown?.path, hidden)
  }

  const folderPath = (name: string) => `${shown?.path === '/' ? '' : (shown?.path ?? '')}/${name}`

  return (
    <Dialog title="Choose a folder" titleId="folder-browser-title" testId="folder-browser" busy={false} onClose={onCancel}>
      <div className="flex min-h-0 flex-col gap-2.5">
        <div className="flex min-w-0 items-center gap-1">
          <Button
            variant="ghost"
            size="icon-xs"
            className="text-muted-foreground"
            aria-label="Up one folder"
            title="Up one folder"
            data-testid="folder-up"
            disabled={shown?.parent == null}
            onClick={() => { if (shown?.parent != null) open(shown.parent, showHidden) }}
          >
            <ArrowUp />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            className="text-muted-foreground"
            aria-label="Home folder"
            title="Home folder"
            data-testid="folder-home"
            disabled={shown === null}
            onClick={() => { if (shown !== null) open(shown.home, showHidden) }}
          >
            <House />
          </Button>
          <span className="min-w-0 flex-1 px-1.5 font-mono text-xs/[18px] text-muted-foreground [overflow-wrap:anywhere]" title={shown?.path} data-testid="folder-path">{shown?.path ?? ''}</span>
        </div>

        {view.state === 'failed' && <div className="rounded-md bg-destructive/10 px-2.5 py-2 text-xs/[17px] text-destructive [overflow-wrap:anywhere]" role="alert">{view.message}</div>}

        <div className="max-h-85 min-h-40 flex-1 overflow-y-auto rounded-xl bg-muted/50 p-1" aria-busy={view.state === 'loading'} data-testid="folder-list">
          <ul className="m-0 list-none p-0" aria-label="Folders">
            {shown?.folders.map((name) => (
              <li key={name}>
                <Item
                  size="xs"
                  className="h-8 w-full flex-nowrap rounded-lg border-transparent px-2 py-0 text-left hover:bg-muted focus-visible:bg-muted"
                  render={<button type="button" data-testid="folder-entry" onClick={() => { open(folderPath(name), showHidden) }} />}
                >
                  <ItemMedia variant="icon" className="text-muted-foreground"><Folder /></ItemMedia>
                  <ItemContent className="min-w-0"><ItemTitle className="block max-w-full truncate text-[13px] font-normal">{name}</ItemTitle></ItemContent>
                  <ChevronRight className="size-3 flex-none text-muted-foreground/70" />
                </Item>
              </li>
            ))}
          </ul>
          {view.state === 'ready' && view.listing.folders.length === 0 && <p className="m-0 px-2 py-2.5 text-xs/[17px] text-muted-foreground">No folders in here.</p>}
          {view.state === 'loading' && shown === null && <p className="m-0 px-2 py-2.5 text-xs/[17px] text-muted-foreground">Loading folders</p>}
          {shown?.truncated === true && <p className="m-0 px-2 py-2.5 text-xs/[17px] text-muted-foreground">Only the first folders are shown. Type the path in the field instead.</p>}
        </div>

        <DialogFooter className="flex-row items-center">
          <Label className="flex-1 cursor-pointer gap-2 text-xs font-normal text-muted-foreground">
            <Switch size="sm" nativeButton render={<button type="button" />} checked={showHidden} data-testid="folder-hidden" onCheckedChange={toggleHidden} />
            Show hidden folders
          </Label>
          <Button variant="outline" data-testid="folder-cancel" onClick={onCancel}>Cancel</Button>
          <Button
            data-testid="folder-choose"
            disabled={shown === null || view.state === 'loading'}
            onClick={() => { if (shown !== null) onChoose(shown.path) }}
          >
            Choose this folder
          </Button>
        </DialogFooter>
      </div>
    </Dialog>
  )
}
