import { z } from 'zod'

export const ConfigValue = z.object({ value: z.string(), name: z.string(), description: z.string().optional() })
export type ConfigValue = z.infer<typeof ConfigValue>

export const ConfigGroup = z.object({ group: z.string(), name: z.string(), options: z.array(ConfigValue) })
export type ConfigGroup = z.infer<typeof ConfigGroup>

// Which ACP method changes the option: set_config_option, or set_mode for a mode list the agent
// sent in `modes` without a matching config option.
export const ConfigSource = z.enum(['config-option', 'session-mode'])
export type ConfigSource = z.infer<typeof ConfigSource>

const optionBase = {
  id: z.string().min(1),
  name: z.string(),
  description: z.string().optional(),
  category: z.string().optional(),
  source: ConfigSource,
}

export const ConfigOption = z.discriminatedUnion('type', [
  z.object({ ...optionBase, type: z.literal('select'), currentValue: z.string(), options: z.union([z.array(ConfigValue), z.array(ConfigGroup)]) }),
  z.object({ ...optionBase, type: z.literal('boolean'), currentValue: z.boolean() }),
])
export type ConfigOption = z.infer<typeof ConfigOption>

export const ConfigChoice = z.union([z.string(), z.boolean()])
export type ConfigChoice = z.infer<typeof ConfigChoice>

const isGroups = (options: readonly ConfigValue[] | readonly ConfigGroup[]): options is readonly ConfigGroup[] => options.some((entry) => 'group' in entry)

export function selectValues(option: Extract<ConfigOption, { type: 'select' }>): ConfigValue[] {
  return isGroups(option.options) ? option.options.flatMap((group) => group.options) : [...option.options]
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

const SINGLE_CATEGORIES: ReadonlySet<string> = new Set(['mode', 'model', 'thought_level'])

// Defaults are keyed by category for the three single-selector categories so that agents which name
// the same thing differently (effort, reasoning_effort) share a key. The other categories can hold
// several options at once (claude has two model_config options), so those stay keyed by id.
export function defaultKey(option: ConfigOption): string {
  return option.category !== undefined && SINGLE_CATEGORIES.has(option.category) ? option.category : option.id
}
