import { optionOfCategory, valueLabel } from '@mishu/protocol'
import type { ConfigOption } from '@mishu/protocol'

const SUMMARY_CATEGORIES = ['model', 'thought_level'] as const

export function settingsSummary(options: readonly ConfigOption[]): string {
  const parts = SUMMARY_CATEGORIES.flatMap((category) => {
    const option = optionOfCategory(options, category)
    return option === undefined ? [] : [valueLabel(option)]
  })
  return parts.length === 0 ? 'Settings' : parts.join(' · ')
}
