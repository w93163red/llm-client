import { BookOpen, PenLine, Plug } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ComponentType } from 'react'
import type { SlotEntryView } from '@mishu/protocol'
import { z } from 'zod'
import { SkillsSettings } from './SkillsSettings.tsx'
import { WritingSettings } from './WritingSettings.tsx'

export interface SectionProps {
  readonly entry: SlotEntryView
  readonly focusSkill: string | null
}

export interface SettingsPage {
  readonly id: string
  readonly label: string
  readonly icon: LucideIcon
  readonly entry: SlotEntryView
  readonly Section: ComponentType<SectionProps>
}

const SKILLS_SECTION = 'skill-review/self-improvement'

const SECTIONS: Readonly<Record<string, ComponentType<SectionProps>>> = {
  [SKILLS_SECTION]: SkillsSettings,
  'writing/settings': WritingSettings,
}

const ICONS: Readonly<Record<string, LucideIcon>> = {
  'book-open': BookOpen,
  'pen-line': PenLine,
}

const PageField = z.object({ page: z.object({ id: z.string().min(1), label: z.string().min(1), icon: z.string().optional() }) })

export function skillsPageId(entries: readonly SlotEntryView[]): string | null {
  return settingsPages(entries).find((page) => `${page.entry.plugin}/${page.entry.id}` === SKILLS_SECTION)?.id ?? null
}

export function settingsPages(entries: readonly SlotEntryView[]): SettingsPage[] {
  return entries.flatMap((entry) => {
    const Section = SECTIONS[`${entry.plugin}/${entry.id}`]
    const parsed = PageField.safeParse(entry.payload)
    if (Section === undefined || !parsed.success) return []
    const { id, label, icon } = parsed.data.page
    return [{ id, label, icon: ICONS[icon ?? ''] ?? Plug, entry, Section }]
  }).sort((a, b) => a.entry.order - b.entry.order)
}
