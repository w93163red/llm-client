import { Check, ChevronDown, Folder, FolderSearch } from 'lucide-react'
import { useState } from 'react'
import type { Api } from '../api/client.ts'
import { cx } from '../lib/cx.ts'
import { basename } from '../lib/format.ts'
import { cwdProblem } from '../sessions/newSession.ts'
import { FolderBrowser } from './FolderBrowser.tsx'
import { SettingsPopover } from './SettingsPopover.tsx'
import styles from './FolderPicker.module.css'

export interface FolderPickerProps {
  api: Api
  cwd: string
  recents: readonly string[]
  disabled: boolean
  onChange: (cwd: string) => void
}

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
            <Folder className={cx(problem !== null && styles['problem'])} />
            <span className={cx(styles['name'], problem !== null && styles['problem'])} data-testid="folder-name" data-problem={problem !== null ? '' : undefined}>{shown}</span>
            <ChevronDown className={styles['chev']} />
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
            <label className={styles['path']}>
              <span className={styles['caption']}>Folder path</span>
              <input
                className={styles['cwd']}
                placeholder="/absolute/path/to/your/project"
                spellCheck={false}
                value={cwd}
                data-nav
                data-autofocus
                data-testid="folder-path-input"
                onChange={(event) => { onChange(event.target.value) }}
                onKeyDown={(event) => { if (event.key === 'Enter') nav.close() }}
              />
            </label>
            {recents.length > 0 && (
              <>
                <div className={styles['header']}>Recent</div>
                <div role="menu" aria-label="Recent folders" className={styles['list']} data-testid="recent-folders">
                  {recents.map((path, index) => (
                    <button
                      key={path}
                      type="button"
                      role="menuitemradio"
                      aria-checked={path === current}
                      className={styles['row']}
                      title={path}
                      data-nav
                      data-testid="recent-folder"
                      onClick={() => { onChange(path); nav.close() }}
                    >
                      <span className={styles['who']}>
                        <span className={styles['nm']} data-testid="recent-folder-name">{labels[index]}</span>
                        <span className={styles['sub']} data-testid="recent-folder-path">{path}</span>
                      </span>
                      {path === current && <Check className={styles['check']} />}
                    </button>
                  ))}
                </div>
              </>
            )}
            <button type="button" className={cx(styles['row'], styles['browse'])} data-nav data-testid="folder-browse" disabled={choosing} onClick={() => { nav.close(); void browse() }}>
              <FolderSearch />
              Browse…
            </button>
          </>
        )}
      </SettingsPopover>
      {browsing && <FolderBrowser api={api} onChoose={(path) => { setBrowsing(false); onChange(path) }} onCancel={() => { setBrowsing(false) }} />}
    </>
  )
}
