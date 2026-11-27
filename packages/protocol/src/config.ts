import { z } from 'zod'

export const ConfigValue = z.object({ value: z.string(), name: z.string(), description: z.string().optional() })
export type ConfigValue = z.infer<typeof ConfigValue>

export const ConfigGroup = z.object({ group: z.string(), name: z.string(), options: z.array(ConfigValue) })
export type ConfigGroup = z.infer<typeof ConfigGroup>

export const ConfigSource = z.enum(['config-option', 'session-mode'])
export type ConfigSource = z.infer<typeof ConfigSource>

const optionBase = {
  id: z.string().min(1),
  name: z.string(),
  description: z.string().optional(),
  category: z.string().optional(),
  source: ConfigSource,
}

export const SelectOption = z.object({ ...optionBase, type: z.literal('select'), currentValue: z.string(), options: z.union([z.array(ConfigValue), z.array(ConfigGroup)]) })
export type SelectOption = z.infer<typeof SelectOption>

export const ConfigOption = z.discriminatedUnion('type', [
  SelectOption,
  z.object({ ...optionBase, type: z.literal('boolean'), currentValue: z.boolean() }),
])
export type ConfigOption = z.infer<typeof ConfigOption>

export const ConfigChoice = z.union([z.string(), z.boolean()])
export type ConfigChoice = z.infer<typeof ConfigChoice>

const isGroup = (entry: ConfigValue | ConfigGroup): entry is ConfigGroup => 'group' in entry

export function selectSections(option: SelectOption): { group: ConfigGroup | null; values: ConfigValue[] }[] {
  const entries: readonly (ConfigValue | ConfigGroup)[] = option.options
  const groups = entries.filter(isGroup)
  if (groups.length > 0) return groups.map((group) => ({ group, values: group.options }))
  return [{ group: null, values: entries.filter((entry): entry is ConfigValue => !isGroup(entry)) }]
}

export function selectValues(option: SelectOption): ConfigValue[] {
  return selectSections(option).flatMap((section) => section.values)
}

export function offers(option: ConfigOption, value: ConfigChoice): boolean {
  if (option.type === 'boolean') return typeof value === 'boolean'
  return typeof value === 'string' && selectValues(option).some((entry) => entry.value === value)
}

export function valueLabel(option: ConfigOption): string {
  if (option.type === 'boolean') return option.currentValue ? 'On' : 'Off'
  return selectValues(option).find((entry) => entry.value === option.currentValue)?.name ?? option.currentValue
}

export function optionOfCategory(options: readonly ConfigOption[], category: string): ConfigOption | undefined {
  return options.find((option) => option.category === category)
}

const CATEGORY_KEYED: ReadonlySet<string> = new Set(['mode', 'model', 'thought_level'])

export function defaultKey(option: ConfigOption): string {
  return option.category !== undefined && CATEGORY_KEYED.has(option.category) ? option.category : option.id
}
