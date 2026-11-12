import { ArrowUp, ChevronRight, Folder, House } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import type { FolderListing } from '@mishu/protocol'
import type { Api } from '../api/client.ts'
import { cx } from '../lib/cx.ts'
import styles from './FolderBrowser.module.css'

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
  const dialog = useRef<HTMLDivElement>(null)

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
    dialog.current?.focus()
    open(undefined, false)
    return () => {
      latest.current++
      if (before instanceof HTMLElement) before.focus()
    }
  }, [])

  const keepFocusInside = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      onCancel()
      return
    }
    if (event.key !== 'Tab' || dialog.current === null) return
    const stops = [...dialog.current.querySelectorAll<HTMLElement>('button:not(:disabled), input')]
    const first = stops[0]
    const last = stops.at(-1)
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {
      event.preventDefault()
      last?.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first?.focus()
    }
  }

  const toggleHidden = (hidden: boolean) => {
    setShowHidden(hidden)
    open(shown?.path, hidden)
  }

  const folderPath = (name: string) => `${shown?.path === '/' ? '' : (shown?.path ?? '')}/${name}`

  return (
    <div className={styles['mask']} onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel() }}>
      <div
        ref={dialog}
        tabIndex={-1}
        className={styles['dialog']}
        role="dialog"
        aria-modal="true"
        aria-labelledby="folder-browser-title"
        data-testid="folder-browser"
        onKeyDown={keepFocusInside}
      >
        <h2 id="folder-browser-title" className={styles['title']}>Choose a folder</h2>
        <div className={styles['where']}>
          <button
            type="button"
            className={styles['nav']}
            aria-label="Up one folder"
            title="Up one folder"
            data-testid="folder-up"
            disabled={shown?.parent == null}
            onClick={() => { if (shown?.parent != null) open(shown.parent, showHidden) }}
          >
            <ArrowUp />
          </button>
          <button
            type="button"
            className={styles['nav']}
            aria-label="Home folder"
            title="Home folder"
            data-testid="folder-home"
            disabled={shown === null}
            onClick={() => { if (shown !== null) open(shown.home, showHidden) }}
          >
            <House />
          </button>
          <span className={styles['path']} title={shown?.path} data-testid="folder-path">{shown?.path ?? ''}</span>
        </div>

        {view.state === 'failed' && <div className={styles['failure']} role="alert">{view.message}</div>}

        <div className={cx(styles['panel'], 'scroll')} aria-busy={view.state === 'loading'} data-testid="folder-list">
          <ul className={styles['list']} aria-label="Folders">
            {shown?.folders.map((name) => (
              <li key={name}>
                <button type="button" className={styles['row']} data-testid="folder-entry" onClick={() => { open(folderPath(name), showHidden) }}>
                  <Folder />
                  <span className={styles['name']}>{name}</span>
                  <ChevronRight className={styles['go']} />
                </button>
              </li>
            ))}
          </ul>
          {view.state === 'ready' && view.listing.folders.length === 0 && <p className={styles['empty']}>No folders in here.</p>}
          {view.state === 'loading' && shown === null && <p className={styles['empty']}>Loading folders</p>}
          {shown?.truncated === true && <p className={styles['empty']}>Only the first folders are shown. Type the path in the field instead.</p>}
        </div>

        <div className={styles['actions']}>
          <label className={styles['hidden']}>
            <input type="checkbox" data-testid="folder-hidden" checked={showHidden} onChange={(event) => { toggleHidden(event.target.checked) }} />
            Show hidden folders
          </label>
          <button type="button" className={styles['cancel']} data-testid="folder-cancel" onClick={onCancel}>Cancel</button>
          <button
            type="button"
            className={styles['choose']}
            data-testid="folder-choose"
            disabled={shown === null || view.state === 'loading'}
            onClick={() => { if (shown !== null) onChoose(shown.path) }}
          >
            Choose this folder
          </button>
        </div>
      </div>
    </div>
  )
}
