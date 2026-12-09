import { z } from 'zod'

export const A2UI_VERSION = '1.0'

export const UiMessage = z.looseObject({ version: z.literal(A2UI_VERSION) })
export type UiMessage = z.infer<typeof UiMessage>

export const A2uiAction = z.object({
  name: z.string().min(1),
  surfaceId: z.string().min(1),
  sourceComponentId: z.string().min(1),
  context: z.record(z.string(), z.unknown()),
})
export type A2uiAction = z.infer<typeof A2uiAction>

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
const OPENING_FENCE = /^(`{3,})json$/

function fenceFor(json: string): string {
  const longest = Math.max(0, ...(json.match(/`+/g) ?? []).map((run) => run.length))
  return '`'.repeat(Math.max(3, longest + 1))
}

export function formatActionMessage(action: A2uiAction): string {
  const json = JSON.stringify({ name: action.name, surfaceId: action.surfaceId, sourceComponentId: action.sourceComponentId, context: action.context }, null, 2)
  const fence = fenceFor(json)
  return [
    HEADER,
    `Action "${action.name}" on surface "${action.surfaceId}".`,
    `${fence}json`,
    json,
    fence,
  ].join('\n')
}

export function parseActionMessage(text: string): A2uiAction | undefined {
  const lines = text.split('\n')
  if (lines[0] !== HEADER) return undefined
  const opening = lines.findIndex((line) => OPENING_FENCE.test(line))
  const fence = OPENING_FENCE.exec(lines[opening] ?? '')?.[1]
  if (fence === undefined || lines.at(-1) !== fence) return undefined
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
  return JSON.stringify(value) ?? ''
}

export interface ActionLine {
  readonly headline: string
  readonly detail: string
}

export function describeAction(action: A2uiAction): ActionLine {
  const entries = Object.entries(action.context).map(([key, value]) => `${key}: ${plain(value)}`)
  const joined = entries.join(', ')
  return {
    headline: `You chose ${action.name} in ${action.surfaceId}`,
    detail: joined.length > MAX_DETAIL ? `${joined.slice(0, MAX_DETAIL - 1)}…` : joined,
  }
}
