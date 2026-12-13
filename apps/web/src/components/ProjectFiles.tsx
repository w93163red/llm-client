import { ChevronRight, File, Folder, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ProjectDirectory } from '@mishu/protocol'
import { useApi } from '../state/api-context.tsx'
import { useWritingUi } from '../state/writing.tsx'
import { cn } from '../lib/utils.ts'
import { IconButton } from './IconButton.tsx'
import { Button } from './ui/button.tsx'

const NOTE = 'px-1.5 py-1.5 text-xs text-muted-foreground'

interface DirectoryProps {
  readonly sessionId: string
  readonly path: string
  readonly revision: number
  readonly onOpen: (path: string) => void
}

type Listing =
  | { readonly state: 'loading' }
  | { readonly state: 'ready'; readonly directory: ProjectDirectory }
  | { readonly state: 'error'; readonly message: string }

function Directory({ sessionId, path, revision, onOpen }: DirectoryProps) {
  const api = useApi()
  const [listing, setListing] = useState<Listing>({ state: 'loading' })
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set())

  useEffect(() => {
    let current = true
    api.projectDirectory(sessionId, path).then(
      (directory) => { if (current) setListing({ state: 'ready', directory }) },
      (error: unknown) => {
        if (current) setListing({ state: 'error', message: error instanceof Error ? error.message : 'Could not list this folder.' })
      },
    )
    return () => { current = false }
  }, [api, sessionId, path, revision])

  const toggle = (name: string) => {
    setOpened((previous) => {
      const next = new Set(previous)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  if (listing.state === 'loading') return <div className={NOTE} role="status">Loading files…</div>
  if (listing.state === 'error') return <div className={NOTE} role="alert">{listing.message}</div>
  const { entries, truncated } = listing.directory
  if (entries.length === 0) return <div className={NOTE}>This folder is empty.</div>

  return (
    <>
      <ul className="m-0 flex list-none flex-col p-0">
        {entries.map(({ name, kind }) => {
          const entryPath = path === '.' ? name : path + '/' + name
          const directory = kind === 'directory'
          const open = opened.has(name)
          return (
            <li key={name}>
              <Button
                variant="ghost"
                size="sm"
                className="w-full min-w-0 justify-start rounded-lg font-normal text-foreground"
                title={entryPath}
                aria-expanded={directory ? open : undefined}
                onClick={() => { if (directory) toggle(name); else onOpen(entryPath) }}
              >
                {directory ? <ChevronRight aria-hidden="true" className={cn('text-muted-foreground transition-transform motion-reduce:transition-none', open && 'rotate-90')} /> : <span aria-hidden="true" className="size-4 flex-none" />}
                {directory ? <Folder aria-hidden="true" className="text-muted-foreground" /> : <File aria-hidden="true" className="text-muted-foreground" />}
                <span className="min-w-0 truncate">{name}</span>
              </Button>
              {directory && open && (
                <div className="ms-4 flex flex-col border-s ps-1">
                  <Directory sessionId={sessionId} path={entryPath} revision={revision} onOpen={onOpen} />
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {truncated && <div className={NOTE}>This folder has more files than can be shown.</div>}
    </>
  )
}

export function ProjectFiles({ sessionId }: { readonly sessionId: string }) {
  const [revision, setRevision] = useState(0)
  const { openProjectFile } = useWritingUi()
  return (
    <div className="min-w-0 px-3 pt-2 pb-4" data-testid="files-view">
      <div className="flex min-h-8 items-center justify-between text-[13px] font-medium text-foreground">
        <span>Project files</span>
        <IconButton icon={RefreshCw} label="Refresh project files" onClick={() => { setRevision((current) => current + 1) }} />
      </div>
      <Directory sessionId={sessionId} path="." revision={revision} onOpen={openProjectFile} />
    </div>
  )
}
