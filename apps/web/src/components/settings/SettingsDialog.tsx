import { X } from 'lucide-react'
import { useRef } from 'react'
import type { CSSProperties } from 'react'
import type { SlotEntryView } from '@mishu/protocol'
import { LAYOUT_SPECS } from '../../lib/layout.ts'
import { cn } from '../../lib/utils.ts'
import { usePluginClients } from '../../plugins/PluginClients.tsx'
import { settingsHash } from '../../state/route.ts'
import { useElementSize } from '../../state/useElementSize.ts'
import { usePane } from '../../state/usePane.ts'
import type { SettingsRoute } from '../../state/route.ts'
import { IconButton } from '../IconButton.tsx'
import { ResizeHandle } from '../ResizeHandle.tsx'
import { buttonVariants } from '../ui/button.tsx'
import { Dialog, DialogContent, DialogTitle } from '../ui/dialog.tsx'
import { GENERAL_PAGE, settingsPages } from './sections.ts'
import type { SettingsPage } from './sections.ts'
import styles from './Settings.module.css'

export interface SettingsDialogProps {
  readonly entries: readonly SlotEntryView[]
  readonly route: SettingsRoute
  readonly onClose: () => void
}

const PAGE_MIN = 320

function Layout({ pages, current, route, onClose }: { pages: readonly SettingsPage[]; current: SettingsPage; route: SettingsRoute; onClose: () => void }) {
  const nav = usePane('settingsNav')
  const dialog = useRef<HTMLDivElement>(null)
  const { width } = useElementSize(() => dialog.current)
  const { min, max: ceiling } = LAYOUT_SPECS.settingsNav
  const max = width > 0 ? Math.max(min, Math.min(ceiling, width - PAGE_MIN)) : ceiling
  const navSize = Math.min(nav.size, max)
  const navWidth = { '--settings-nav-w': `${String(navSize)}px` } as CSSProperties
  return (
    <div ref={dialog} className={cn(styles['dialog'], 'grid')} data-testid="settings" style={navWidth}>
      <nav className="flex flex-col gap-0.5 overflow-auto pb-4" aria-label="Settings pages">
        <DialogTitle render={<h1 />} className="m-0 py-[22px] pr-3 pb-3.5 pl-6 text-base/6 font-medium">Settings</DialogTitle>
        {pages.map((page) => (
          <a
            key={page.id}
            href={settingsHash(page.id)}
            className={cn(buttonVariants({ variant: 'ghost' }), 'mr-2 ml-3 h-10 justify-start gap-2 rounded-(--r-md) px-3 text-sm/[22px] font-normal no-underline aria-[current=page]:bg-muted [&_svg]:text-muted-foreground aria-[current=page]:[&_svg]:text-foreground')}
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
      <div className="flex min-h-0 min-w-0 flex-col">
        <div className="flex flex-none justify-end px-3.5 pt-3">
          <IconButton icon={X} label="Close" onClick={onClose} />
        </div>
        <div className="scroll min-h-0 flex-1 py-4 pr-7 pb-7 pl-6" data-testid="settings-page">
          <current.Section key={current.id} entry={current.entry} focusSkill={current.id === route.page ? route.skill : null} />
        </div>
      </div>
    </div>
  )
}

export function SettingsDialog({ entries, route, onClose }: SettingsDialogProps) {
  const clients = usePluginClients()
  const pages = settingsPages(entries, clients.has)
  const current = pages.find((page) => page.id === route.page) ?? GENERAL_PAGE
  const popup = useRef<HTMLDivElement>(null)
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent ref={popup} initialFocus={popup} showCloseButton={false} className="w-[min(800px,calc(100%-48px))] max-w-none gap-0 overflow-hidden rounded-(--r-panel) p-0 sm:max-w-none">
        <Layout pages={pages} current={current} route={route} onClose={onClose} />
      </DialogContent>
    </Dialog>
  )
}
