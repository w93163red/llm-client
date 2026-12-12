import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '../lib/utils.ts'
import { Button } from './ui/button.tsx'
import { Item, ItemContent, ItemMedia, ItemTitle } from './ui/item.tsx'
import { Switch } from './ui/switch.tsx'

interface RowProps {
  readonly rowKey: string
  readonly testId: string
  readonly icon: ReactNode
  readonly name: string
  readonly disabled?: boolean
  readonly title?: string | undefined
  readonly category?: string | undefined
}

const ROW = 'min-h-8 w-full gap-2 rounded-xl border-transparent px-2.5 py-1 text-left text-[13px] outline-none hover:bg-muted focus-visible:bg-muted disabled:pointer-events-none disabled:opacity-60 has-[:disabled]:opacity-60'
const ICON = 'text-muted-foreground [&_svg:not([class*=size-])]:size-3.5'

export function SettingsRow({ rowKey, testId, icon, name, value, valueTestId, disabled = false, title, category, onOpen }: RowProps & { value: string; valueTestId: string; onOpen: () => void }) {
  return (
    <Item
      size="xs"
      className={cn(ROW, 'flex-nowrap')}
      render={<button type="button" disabled={disabled} data-nav="" data-row={rowKey} data-category={category} data-testid={testId} title={title} onClick={onOpen} />}
    >
      <ItemMedia className={ICON}>{icon}</ItemMedia>
      <ItemContent className="min-w-0"><ItemTitle className="block max-w-full truncate">{name}</ItemTitle></ItemContent>
      <span className="max-w-[55%] truncate text-muted-foreground" data-testid={valueTestId}>{value}</span>
      <ChevronRight className="size-3 flex-none text-muted-foreground/70" />
    </Item>
  )
}

export function SettingsSwitchRow({ rowKey, testId, icon, name, checked, disabled = false, title, category, onToggle }: RowProps & { checked: boolean; onToggle: () => void }) {
  return (
    <Item size="xs" className={cn(ROW, 'cursor-pointer flex-nowrap')} render={<label title={title} />}>
      <ItemMedia className={ICON}>{icon}</ItemMedia>
      <ItemContent className="min-w-0"><ItemTitle className="block max-w-full truncate">{name}</ItemTitle></ItemContent>
      <Switch
        size="sm"
        nativeButton
        render={<button type="button" />}
        checked={checked}
        disabled={disabled}
        data-nav=""
        data-row={rowKey}
        data-category={category}
        data-testid={testId}
        onCheckedChange={onToggle}
      />
    </Item>
  )
}

export function SettingsBack({ name, onBack }: { name: string; onBack: () => void }) {
  return (
    <Button variant="ghost" size="xs" className="h-7 w-full justify-start gap-1 rounded-xl pr-2 pl-1 text-xs font-medium text-muted-foreground hover:text-foreground" data-nav="" data-testid="settings-back" onClick={onBack}>
      <ChevronLeft />
      {name}
    </Button>
  )
}
