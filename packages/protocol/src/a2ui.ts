import { z } from 'zod'

export const A2UI_VERSION = '1.0'

export const UiPlacement = z.enum(['inline', 'panel'])
export type UiPlacement = z.infer<typeof UiPlacement>

export const UiMessage = z.looseObject({ version: z.literal(A2UI_VERSION) })
export type UiMessage = z.infer<typeof UiMessage>

export const A2uiAction = z.object({
  name: z.string().min(1),
  surfaceId: z.string().min(1),
  sourceComponentId: z.string().min(1),
  context: z.record(z.string(), z.unknown()),
})
export type A2uiAction = z.infer<typeof A2uiAction>

export const MAX_SUMMARY_TEXT = 200
export const MAX_SUMMARY_FIELDS = 20

export const ActionSummary = z.object({
  label: z.string().min(1).max(MAX_SUMMARY_TEXT).optional(),
  fields: z.array(z.object({
    label: z.string().min(1).max(MAX_SUMMARY_TEXT).optional(),
    value: z.string().min(1).max(MAX_SUMMARY_TEXT),
  })).max(MAX_SUMMARY_FIELDS),
})
export type ActionSummary = z.infer<typeof ActionSummary>

export const A2uiActionRequest = A2uiAction.extend({ summary: ActionSummary.optional() })
export type A2uiActionRequest = z.infer<typeof A2uiActionRequest>

export const A2UI_MESSAGE_KEYS = ['createSurface', 'updateComponents', 'updateDataModel', 'deleteSurface', 'callRendererFunction', 'agentFunctionResponse'] as const
export type A2uiMessageKey = (typeof A2UI_MESSAGE_KEYS)[number]

export function messageKeyOf(message: UiMessage): A2uiMessageKey | undefined {
  return A2UI_MESSAGE_KEYS.find((key) => key in message)
}

export function surfaceIdOf(message: UiMessage): string | undefined {
  const key = messageKeyOf(message)
  const body = key === undefined ? undefined : message[key]
  if (typeof body !== 'object' || body === null || !('surfaceId' in body)) return undefined
  return typeof body.surfaceId === 'string' && body.surfaceId !== '' ? body.surfaceId : undefined
}

const HEADER = 'The user acted on the interactive UI you showed with show_ui.'
const FENCE = '```'
const OPENING_FENCE = `${FENCE}json`

export function formatActionMessage(action: A2uiAction): string {
  const json = JSON.stringify({ name: action.name, surfaceId: action.surfaceId, sourceComponentId: action.sourceComponentId, context: action.context }, null, 2)
  return [
    HEADER,
    `Action ${JSON.stringify(action.name)} on surface ${JSON.stringify(action.surfaceId)}.`,
    OPENING_FENCE,
    json,
    FENCE,
  ].join('\n')
}

export function parseActionMessage(text: string): A2uiAction | undefined {
  const lines = text.split('\n')
  if (lines[0] !== HEADER) return undefined
  const opening = lines.indexOf(OPENING_FENCE)
  if (opening < 0 || lines.at(-1) !== FENCE) return undefined
  try {
    const parsed = A2uiAction.safeParse(JSON.parse(lines.slice(opening + 1, -1).join('\n')))
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}

const MAX_DETAIL = 120

function plain(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(plain).join(', ')
  return JSON.stringify(value)
}

export interface ActionLine {
  readonly headline: string
  readonly detail: string
}

const ANSWERED = 'You answered'

function clipped(text: string): string {
  return text.length > MAX_DETAIL ? `${text.slice(0, MAX_DETAIL - 1)}…` : text
}

export function describeAction(action: A2uiAction, summary?: ActionSummary): ActionLine {
  if (summary !== undefined && (summary.label !== undefined || summary.fields.length > 0)) {
    const fields = summary.fields.map(({ label, value }) => (label === undefined ? value : `${label}${/[?!.:]$/.test(label) ? '' : ':'} ${value}`))
    return { headline: summary.label ?? ANSWERED, detail: clipped(fields.join(', ')) }
  }
  const entries = Object.entries(action.context).map(([key, value]) => `${key}: ${plain(value)}`)
  return { headline: `You chose ${action.name} in ${action.surfaceId}`, detail: clipped(entries.join(', ')) }
}
