import { LogOut, MessageSquare, Monitor, Moon, Puzzle, Search, Settings, SquareTerminal, Sun } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { RailBadge } from '@mishu/protocol'
import type { SlotEntryView } from '@mishu/protocol'
import { cx } from '../lib/cx.ts'
import { pluginIcon } from '../plugins/icons.ts'
import type { ThemePreference } from '../state/theme.ts'
import { slotKey } from './slots.tsx'
import styles from './Rail.module.css'

const THEME_ICONS: Record<ThemePreference, LucideIcon> = { light: Sun, dark: Moon, system: Monitor }

function badgeOf(entry: SlotEntryView): RailBadge | null {
  const parsed = RailBadge.safeParse(entry.payload['badge'])
  return parsed.success ? parsed.data : null
}

function RailButton({ icon: Icon, label, active = false, testId, badge = null, onClick }: { icon: LucideIcon; label: string; active?: boolean; testId?: string; badge?: RailBadge | null; onClick?: () => void }) {
  return (
    <button type="button" title={label} aria-label={badge?.kind === 'count' ? `${label}, ${String(badge.value)}` : label} aria-current={active ? 'page' : undefined} data-testid={testId} className={cx(styles['btn'], active && styles['active'])} onClick={onClick}>
      <Icon />
      {badge !== null && <span className={cx(styles['badge'], badge.kind === 'dim' && styles['dim'], badge.kind === 'dot' && styles['dot'])} data-testid="rail-badge" data-kind={badge.kind}>{badge.kind === 'count' ? badge.value : null}</span>}
    </button>
  )
}

export function Rail({
  theme,
  onCycleTheme,
  settingsOpen,
  onOpenSettings,
  searchOpen,
  onOpenChat,
  onOpenSearch,
  pluginsOpen,
  onOpenPlugins,
  terminalOpen,
  onToggleTerminal,
  pluginEntries,
  activePage,
  onOpenPage,
  onSignOut,
}: {
  theme: ThemePreference
  onCycleTheme: () => void
  settingsOpen: boolean
  onOpenSettings: () => void
  searchOpen: boolean
  onOpenChat: () => void
  onOpenSearch: () => void
  pluginsOpen: boolean
  onOpenPlugins: () => void
  terminalOpen: boolean
  onToggleTerminal: () => void
  pluginEntries: readonly SlotEntryView[]
  activePage: string | null
  onOpenPage: (entry: SlotEntryView) => void
  onSignOut?: () => void
}) {
  const ThemeIcon = THEME_ICONS[theme]
  return (
    <nav className={styles['rail']} aria-label="App">
      <div className={cx('titlebar-drag', styles['dragStrip'])} data-testid="rail-drag" />
      <RailButton icon={MessageSquare} label="Chat" active={!settingsOpen && !pluginsOpen && activePage === null} testId="rail-chat" onClick={onOpenChat} />
      <RailButton icon={Search} label="Search" active={searchOpen} testId="rail-search" onClick={onOpenSearch} />
      <RailButton icon={Puzzle} label="Plugins" active={pluginsOpen} testId="rail-plugins" onClick={onOpenPlugins} />
      <div className={styles['sep']} />
      <RailButton icon={SquareTerminal} label="Terminal" active={terminalOpen} testId="rail-terminal" onClick={onToggleTerminal} />
      {pluginEntries.map((entry) => {
        const label = entry.payload['label']
        const icon = entry.payload['icon']
        return (
          <RailButton
            key={slotKey(entry)}
            icon={pluginIcon(typeof icon === 'string' ? icon : undefined)}
            label={typeof label === 'string' ? label : entry.id}
            active={activePage === slotKey(entry)}
            testId={`rail-${entry.plugin}-${entry.id}`}
            badge={badgeOf(entry)}
            onClick={() => { onOpenPage(entry) }}
          />
        )
      })}
      <div className={styles['spacer']} />
      <button
        type="button"
        className={styles['btn']}
        title={`Theme: ${theme}. Click to change.`}
        aria-label={`Theme: ${theme}`}
        data-testid="theme-toggle"
        data-theme-preference={theme}
        onClick={onCycleTheme}
      >
        <ThemeIcon />
      </button>
      <RailButton icon={Settings} label="Settings" active={settingsOpen} testId="rail-settings" onClick={onOpenSettings} />
      {onSignOut === undefined ? null : <RailButton icon={LogOut} label="Sign out" testId="rail-sign-out" onClick={onSignOut} />}
    </nav>
  )
}
