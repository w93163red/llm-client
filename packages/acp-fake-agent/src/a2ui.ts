import { parseActionMessage } from '@mishu/protocol'

export interface A2uiReply {
  readonly said: string
  readonly args: Record<string, unknown>
}

export function a2uiReply(text: string): A2uiReply | undefined {
  const action = parseActionMessage(text)
  if (action === undefined) return undefined
  const context = JSON.stringify(action.context)
  return {
    said: `ui action ${action.name}: ${context}`,
    args: { messages: [{ version: '1.0', updateDataModel: { surfaceId: action.surfaceId, path: '/status', value: `Received ${action.name}: ${context}` } }] },
  }
}
