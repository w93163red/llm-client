import { LogOut, MessageSquare, Monitor, Moon, Puzzle, Search, Settings, SquareTerminal, Sun } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { RailBadge } from '@mishu/protocol'
import type { SlotEntryView } from '@mishu/protocol'
import { cn } from '../lib/utils.ts'
import { pluginIcon } from '../plugins/icons.ts'
import type { ThemePreference } from '../state/theme.ts'
import { slotKey } from './slots.tsx'
import { Badge } from './ui/badge.tsx'
import { Button } from './ui/button.tsx'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip.tsx'

const THEME_ICONS: Record<ThemePreference, LucideIcon> = { light: Sun, dark: Moon, system: Monitor }

function badgeOf(entry: SlotEntryView): RailBadge | null {
  const parsed = RailBadge.safeParse(entry.payload['badge'])
  return parsed.success ? parsed.data : null
}

const RAIL_BUTTON = 'relative size-9 flex-none rounded-(--r-md) text-muted-foreground hover:text-foreground [&_svg:not([class*=size-])]:size-[18px]'

function RailButton({ icon: Icon, label, active = false, testId, badge = null, onClick }: { icon: LucideIcon; label: string; active?: boolean; testId?: string; badge?: RailBadge | null; onClick?: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label={badge?.kind === 'count' ? `${label}, ${String(badge.value)}` : label}
            aria-current={active ? 'page' : undefined}
            data-testid={testId}
            className={cn(RAIL_BUTTON, active && 'bg-(--nav-active) text-foreground')}
            onClick={onClick}
          />
        }
      >
        <Icon />
        {badge !== null && (
          <Badge
            className={cn(
              'absolute top-[3px] right-[3px] h-3.5 min-w-3.5 rounded-[7px] bg-(--business) px-1 text-[10px] leading-3.5 font-semibold text-(--label-on-ink)',
              badge.kind === 'dim' && 'bg-(--label-caption)',
              badge.kind === 'dot' && 'top-1.5 right-1.5 size-2 min-w-2 rounded-full p-0',
            )}
            data-testid="rail-badge"
            data-kind={badge.kind}
          >
            {badge.kind === 'count' ? badge.value : null}
          </Badge>
        )}
      </TooltipTrigger>
      <TooltipContent side="right" className="pointer-events-none">{label}</TooltipContent>
    </Tooltip>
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
    <nav
      className="relative flex flex-col items-center gap-1 bg-sidebar bg-[linear-gradient(180deg,var(--sidebar-wash-top)_0,transparent_34%,transparent_64%,var(--sidebar-wash-bottom)_100%)] bg-fixed pt-2 pb-3 after:absolute after:inset-y-0 after:right-0 after:w-[.5px] after:bg-(--border-l3) [:root[data-shell]_&]:pt-[60px] [:root[data-shell]_&]:after:top-[52px]"
      aria-label="App"
    >
      <div className="titlebar-drag absolute inset-x-0 top-0 hidden h-[52px] [:root[data-shell=macos]_&]:block" data-testid="rail-drag" />
      <RailButton icon={MessageSquare} label="Chat" active={!settingsOpen && !pluginsOpen && activePage === null} testId="rail-chat" onClick={onOpenChat} />
      <RailButton icon={Search} label="Search" active={searchOpen} testId="rail-search" onClick={onOpenSearch} />
      <RailButton icon={Puzzle} label="Plugins" active={pluginsOpen} testId="rail-plugins" onClick={onOpenPlugins} />
      <div className="my-1.5 h-[.5px] w-5 bg-(--border-l3)" />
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
      <div className="flex-1" />
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              className={RAIL_BUTTON}
              aria-label={`Theme: ${theme}`}
              data-testid="theme-toggle"
              data-theme-preference={theme}
              onClick={onCycleTheme}
            />
          }
        >
          <ThemeIcon />
        </TooltipTrigger>
        <TooltipContent side="right" className="pointer-events-none">{`Theme: ${theme}. Click to change.`}</TooltipContent>
      </Tooltip>
      <RailButton icon={Settings} label="Settings" active={settingsOpen} testId="rail-settings" onClick={onOpenSettings} />
      {onSignOut === undefined ? null : <RailButton icon={LogOut} label="Sign out" testId="rail-sign-out" onClick={onSignOut} />}
    </nav>
  )
}
