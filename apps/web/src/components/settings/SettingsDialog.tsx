import { X } from 'lucide-react'
import { useEffect } from 'react'
import type { SlotEntryView } from '@mishu/protocol'
import { cx } from '../../lib/cx.ts'
import { settingsHash } from '../../state/route.ts'
import type { SettingsRoute } from '../../state/route.ts'
import { IconButton } from '../IconButton.tsx'
import { settingsPages } from './sections.ts'
import styles from './Settings.module.css'

export interface SettingsDialogProps {
  readonly entries: readonly SlotEntryView[]
  readonly route: SettingsRoute
  readonly onClose: () => void
}

export function SettingsDialog({ entries, route, onClose }: SettingsDialogProps) {
  const pages = settingsPages(entries)
  const current = pages.find((page) => page.id === route.page) ?? pages[0]

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey) }
  }, [onClose])

  return (
    <div className={styles['mask']} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className={styles['dialog']} role="dialog" aria-modal="true" aria-label="Settings" data-testid="settings">
        <nav className={styles['nav']} aria-label="Settings pages">
          <h1 className={styles['title']}>Settings</h1>
          {pages.map((page) => (
            <a
              key={page.id}
              href={settingsHash(page.id)}
              className={cx(styles['item'], page === current && styles['current'])}
              aria-current={page === current ? 'page' : undefined}
            >
              <page.icon aria-hidden />
              {page.label}
            </a>
          ))}
        </nav>
        <div className={styles['col']}>
          <IconButton icon={X} label="Close" className={styles['close']} onClick={onClose} />
          <div className={cx(styles['body'], 'scroll')}>
            {current === undefined ? (
              <div className={styles['empty']}>No plugin has added settings.</div>
            ) : (
              <current.Section key={current.id} entry={current.entry} focusSkill={current.id === route.page ? route.skill : null} />
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
