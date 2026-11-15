import type { LucideIcon } from 'lucide-react'

export interface MenuItem {
  readonly kind: 'item'
  readonly id: string
  readonly label: string
  readonly icon?: LucideIcon | undefined
  readonly danger?: boolean | undefined
  readonly disabledReason?: string | undefined
  readonly run?: (() => void) | undefined
  readonly submenu?: readonly MenuEntry[] | undefined
}

export interface MenuSeparator {
  readonly kind: 'separator'
}

export type MenuEntry = MenuItem | MenuSeparator

export const SEPARATOR: MenuSeparator = { kind: 'separator' }

export function item(id: string, label: string, options: Omit<MenuItem, 'kind' | 'id' | 'label'> = {}): MenuItem {
  return { kind: 'item', id, label, ...options }
}

export function withoutDanglingSeparators(entries: readonly MenuEntry[]): MenuEntry[] {
  const kept: MenuEntry[] = []
  for (const entry of entries) {
    if (entry.kind === 'separator' && (kept.length === 0 || kept.at(-1)?.kind === 'separator')) continue
    kept.push(entry)
  }
  while (kept.at(-1)?.kind === 'separator') kept.pop()
  return kept
}

export function isDisabled(entry: MenuItem): boolean {
  return entry.disabledReason !== undefined
}
