import { SlidersHorizontal } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ComponentType } from 'react'
import type { SlotEntryView } from '@mishu/protocol'
import { z } from 'zod'
import { pluginIcon } from '../../plugins/icons.ts'
import { GeneralSettings } from './GeneralSettings.tsx'
import { PluginSection } from './PluginSection.tsx'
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

export const GENERAL_PAGE: SettingsPage = {
  id: 'general',
  label: 'General',
  icon: SlidersHorizontal,
  entry: { plugin: 'mishu', id: 'general', order: -1, payload: {} },
  Section: GeneralSettings,
}

const SKILLS_SECTION = 'skill-review/self-improvement'

const SECTIONS: Readonly<Record<string, ComponentType<SectionProps>>> = {
  [SKILLS_SECTION]: SkillsSettings,
  'writing/settings': WritingSettings,
}

const PageField = z.object({ page: z.object({ id: z.string().min(1), label: z.string().min(1), icon: z.string().optional() }) })

export function skillsPageId(entries: readonly SlotEntryView[]): string | null {
  return settingsPages(entries).find((page) => `${page.entry.plugin}/${page.entry.id}` === SKILLS_SECTION)?.id ?? null
}

const NO_CLIENTS = () => false

export function settingsPages(entries: readonly SlotEntryView[], hasClient: (plugin: string) => boolean = NO_CLIENTS): SettingsPage[] {
  const fromPlugins = entries.flatMap((entry) => {
    const Section = SECTIONS[`${entry.plugin}/${entry.id}`] ?? (hasClient(entry.plugin) ? PluginSection : undefined)
    const parsed = PageField.safeParse(entry.payload)
    if (Section === undefined || !parsed.success) return []
    const { id, label, icon } = parsed.data.page
    return [{ id, label, icon: pluginIcon(icon), entry, Section }]
  }).sort((a, b) => a.entry.order - b.entry.order)
  return [GENERAL_PAGE, ...fromPlugins]
}
