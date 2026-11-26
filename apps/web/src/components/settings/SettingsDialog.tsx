import { X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { CSSProperties } from 'react'
import type { SlotEntryView } from '@mishu/protocol'
import { cx } from '../../lib/cx.ts'
import { LAYOUT_SPECS } from '../../lib/layout.ts'
import { usePluginClients } from '../../plugins/PluginClients.tsx'
import { settingsHash } from '../../state/route.ts'
import { useElementSize } from '../../state/useElementSize.ts'
import { usePane } from '../../state/usePane.ts'
import type { SettingsRoute } from '../../state/route.ts'
import { IconButton } from '../IconButton.tsx'
import { ResizeHandle } from '../ResizeHandle.tsx'
import { GENERAL_PAGE, settingsPages } from './sections.ts'
import styles from './Settings.module.css'

export interface SettingsDialogProps {
  readonly entries: readonly SlotEntryView[]
  readonly route: SettingsRoute
  readonly onClose: () => void
}

const PAGE_MIN = 320

export function SettingsDialog({ entries, route, onClose }: SettingsDialogProps) {
  const clients = usePluginClients()
  const pages = settingsPages(entries, clients.has)
  const current = pages.find((page) => page.id === route.page) ?? GENERAL_PAGE
  const nav = usePane('settingsNav')
  const dialog = useRef<HTMLDivElement>(null)
  const { width } = useElementSize(() => dialog.current)
  const { min, max: ceiling } = LAYOUT_SPECS.settingsNav
  // The page keeps PAGE_MIN, so a saved width cannot squeeze it out in a narrow window.
  const max = width > 0 ? Math.max(min, Math.min(ceiling, width - PAGE_MIN)) : ceiling
  const navSize = Math.min(nav.size, max)
  const navWidth = { '--settings-nav-w': `${String(navSize)}px` } as CSSProperties

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey) }
  }, [onClose])

  return (
    <div className={styles['mask']} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div ref={dialog} className={styles['dialog']} role="dialog" aria-modal="true" aria-label="Settings" data-testid="settings" style={navWidth}>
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
        <ResizeHandle
          id="settingsNav"
          axis="width"
          label="Resize settings navigation"
          value={navSize}
          min={min}
          max={max}
          sign={1}
          className={styles['navHandle']}
          onResize={nav.resize}
          onCommit={nav.commit}
          onReset={nav.reset}
        />
        <div className={styles['col']}>
          <div className={styles['bar']}>
            <IconButton icon={X} label="Close" onClick={onClose} />
          </div>
          <div className={cx(styles['body'], 'scroll')} data-testid="settings-page">
            <current.Section key={current.id} entry={current.entry} focusSkill={current.id === route.page ? route.skill : null} />
          </div>
        </div>
      </div>
    </div>
  )
}
