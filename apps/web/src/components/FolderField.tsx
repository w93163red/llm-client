import { Folder } from 'lucide-react'
import { useState } from 'react'
import type { Api } from '../api/client.ts'
import { basename } from '../lib/format.ts'
import { FolderBrowser } from './FolderBrowser.tsx'
import styles from './FolderField.module.css'

export interface FolderFieldProps {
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

export function FolderField({ api, cwd, recents, disabled, onChange }: FolderFieldProps) {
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

  const offered = recents.filter((path) => path !== cwd.trim())
  const labels = recentLabels(offered)

  return (
    <>
      <div className={styles['ws']}>
        <label className={styles['field']}>
          <Folder />
          <input
            className={styles['cwd']}
            aria-label="Folder"
            placeholder="/absolute/path/to/your/project"
            spellCheck={false}
            value={cwd}
            disabled={disabled}
            onChange={(event) => { onChange(event.target.value) }}
          />
        </label>
        <button type="button" className={styles['browse']} data-testid="folder-browse" disabled={disabled || choosing} onClick={() => void browse()}>
          Browse
        </button>
      </div>
      {offered.length > 0 && (
        <div className={styles['recent']} role="group" aria-label="Recent folders" data-testid="recent-folders">
          {offered.map((path, index) => (
            <button key={path} type="button" className={styles['pick']} title={path} data-testid="recent-folder" disabled={disabled} onClick={() => { onChange(path) }}>
              {labels[index]}
            </button>
          ))}
        </div>
      )}
      {browsing && <FolderBrowser api={api} onChoose={(path) => { setBrowsing(false); onChange(path) }} onCancel={() => { setBrowsing(false) }} />}
    </>
  )
}
