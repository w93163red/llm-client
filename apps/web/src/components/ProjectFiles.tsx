import { File, Folder, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ProjectDirectory } from '@mishu/protocol'
import { useApi } from '../state/api-context.tsx'
import { useWritingUi } from '../state/writing.tsx'
import { IconButton } from './IconButton.tsx'
import styles from './ProjectFiles.module.css'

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

  if (listing.state === 'loading') return <div className={styles['note']} role="status">Loading files…</div>
  if (listing.state === 'error') return <div className={styles['note']} role="alert">{listing.message}</div>
  const { entries, truncated } = listing.directory
  if (entries.length === 0) return <div className={styles['note']}>This folder is empty.</div>

  return (
    <>
      <ul className={styles['entries']}>
        {entries.map(({ name, kind }) => {
          const entryPath = path === '.' ? name : path + '/' + name
          const directory = kind === 'directory'
          const open = opened.has(name)
          return (
            <li key={name}>
              <button
                type="button"
                className={styles['entry']}
                title={entryPath}
                aria-expanded={directory ? open : undefined}
                onClick={() => { if (directory) toggle(name); else onOpen(entryPath) }}
              >
                {directory ? <Folder aria-hidden="true" /> : <File aria-hidden="true" />}
                <span>{name}</span>
              </button>
              {directory && open && (
                <div className={styles['nested']}>
                  <Directory sessionId={sessionId} path={entryPath} revision={revision} onOpen={onOpen} />
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {truncated && <div className={styles['note']}>This folder has more files than can be shown.</div>}
    </>
  )
}

export function ProjectFiles({ sessionId }: { readonly sessionId: string }) {
  const [revision, setRevision] = useState(0)
  const { openProjectFile } = useWritingUi()
  return (
    <div className={styles['root']} data-testid="files-view">
      <div className={styles['header']}>
        <span>Project files</span>
        <IconButton icon={RefreshCw} label="Refresh project files" onClick={() => { setRevision((current) => current + 1) }} />
      </div>
      <Directory sessionId={sessionId} path="." revision={revision} onOpen={openProjectFile} />
    </div>
  )
}
