import type { ActionPayload, ComponentModel, SurfaceModel } from '@a2ui/web_core'
import { MAX_SUMMARY_FIELDS, MAX_SUMMARY_TEXT } from '@mishu/protocol'
import type { ActionSummary } from '@mishu/protocol'

const INPUTS: ReadonlySet<string> = new Set(['TextField', 'ChoicePicker', 'CheckBox', 'Slider', 'DateTimeInput'])

type Summarized = Pick<SurfaceModel, 'componentsModel' | 'dataModel'>

function clip(text: string): string {
  return text.length > MAX_SUMMARY_TEXT ? `${text.slice(0, MAX_SUMMARY_TEXT - 1)}…` : text
}

function pathOf(binding: unknown): string | undefined {
  if (typeof binding !== 'object' || binding === null || !('@path' in binding)) return undefined
  const path = binding['@path']
  return typeof path === 'string' ? path : undefined
}

function textOf(surface: Summarized, dynamic: unknown): string | undefined {
  const path = pathOf(dynamic)
  const value: unknown = path === undefined ? dynamic : surface.dataModel.get(path)
  const text = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
  return text === '' ? undefined : clip(text)
}

function labelOfText(surface: Summarized, id: unknown): string | undefined {
  const child = typeof id === 'string' ? surface.componentsModel.get(id) : undefined
  return child?.type === 'Text' ? textOf(surface, child.properties['text']) : undefined
}

function optionLabel(surface: Summarized, input: ComponentModel, value: unknown): string | undefined {
  const options: unknown = input.properties['options']
  if (!Array.isArray(options)) return undefined
  const option: unknown = options.find((candidate: unknown) => typeof candidate === 'object' && candidate !== null && 'value' in candidate && candidate.value === value)
  return typeof option === 'object' && option !== null && 'label' in option ? textOf(surface, option.label) : undefined
}

function displayOf(surface: Summarized, input: ComponentModel, value: unknown): string | undefined {
  if (input.type === 'ChoicePicker' && Array.isArray(value)) {
    const shown = value.map((one: unknown) => optionLabel(surface, input, one) ?? textOf(surface, one)).filter((one) => one !== undefined)
    return shown.length === 0 ? undefined : clip(shown.join(', '))
  }
  if (input.type === 'CheckBox') return typeof value === 'boolean' ? (value ? 'Yes' : 'No') : undefined
  return textOf(surface, value)
}

function boundInput(surface: Summarized, path: string): ComponentModel | undefined {
  return [...surface.componentsModel.values].find((component) => INPUTS.has(component.type) && pathOf(component.properties['value']) === path)
}

function contextBindings(button: ComponentModel): [string, unknown][] {
  const action: unknown = button.properties['action']
  const event = typeof action === 'object' && action !== null && 'event' in action ? action.event : undefined
  const context = typeof event === 'object' && event !== null && 'context' in event ? event.context : undefined
  return typeof context === 'object' && context !== null ? Object.entries(context) : []
}

export function summarizeAction(surface: Summarized, action: ActionPayload): ActionSummary | undefined {
  const button = surface.componentsModel.get(action.sourceComponentId)
  if (button === undefined) return undefined
  const fields: ActionSummary['fields'] = []
  for (const [key, binding] of contextBindings(button)) {
    const path = pathOf(binding)
    const input = path === undefined ? undefined : boundInput(surface, path)
    if (input === undefined) continue
    const value = displayOf(surface, input, action.context[key])
    if (value === undefined) continue
    const label = textOf(surface, input.properties['label'])
    fields.push(label === undefined ? { value } : { label, value })
  }
  const label = labelOfText(surface, button.properties['child'])
  if (label === undefined && fields.length === 0) return undefined
  return { ...(label === undefined ? {} : { label }), fields: fields.slice(0, MAX_SUMMARY_FIELDS) }
}
