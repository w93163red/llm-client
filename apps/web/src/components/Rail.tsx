import { LogOut, MessageSquare, Monitor, Moon, Puzzle, Search, Settings, SquareTerminal, Sun } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { cx } from '../lib/cx.ts'
import type { ThemePreference } from '../state/theme.ts'
import styles from './Rail.module.css'

const THEME_ICONS: Record<ThemePreference, LucideIcon> = { light: Sun, dark: Moon, system: Monitor }

function RailButton({ icon: Icon, label, active = false, testId, onClick }: { icon: LucideIcon; label: string; active?: boolean; testId?: string; onClick?: () => void }) {
  return (
    <button type="button" title={label} aria-label={label} aria-current={active ? 'page' : undefined} data-testid={testId} className={cx(styles['btn'], active && styles['active'])} onClick={onClick}>
      <Icon />
    </button>
  )
}

export function Rail({
  theme,
  onCycleTheme,
  settingsOpen,
  onOpenSettings,
  searchOpen,
  onOpenSearch,
  pluginsOpen,
  onOpenPlugins,
  terminalOpen,
  onToggleTerminal,
  onSignOut,
}: {
  theme: ThemePreference
  onCycleTheme: () => void
  settingsOpen: boolean
  onOpenSettings: () => void
  searchOpen: boolean
  onOpenSearch: () => void
  pluginsOpen: boolean
  onOpenPlugins: () => void
  terminalOpen: boolean
  onToggleTerminal: () => void
  onSignOut?: () => void
}) {
  const ThemeIcon = THEME_ICONS[theme]
  return (
    <nav className={styles['rail']} aria-label="App">
      <div className={cx('titlebar-drag', styles['dragStrip'])} data-testid="rail-drag" />
      <RailButton icon={MessageSquare} label="Chat" active={!settingsOpen && !pluginsOpen} />
      <RailButton icon={Search} label="Search" active={searchOpen} testId="rail-search" onClick={onOpenSearch} />
      <RailButton icon={Puzzle} label="Plugins" active={pluginsOpen} testId="rail-plugins" onClick={onOpenPlugins} />
      <div className={styles['sep']} />
      <RailButton icon={SquareTerminal} label="Terminal" active={terminalOpen} testId="rail-terminal" onClick={onToggleTerminal} />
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
