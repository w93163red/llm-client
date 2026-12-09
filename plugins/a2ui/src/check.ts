import { A2uiError, MessageProcessor, RELAXED_VALIDATION, STRICT_VALIDATION } from '@a2ui/web_core'
import type { ProcessableMessagePayload, ValidationConfig } from '@a2ui/web_core'
import { basicCatalog } from '@a2ui/web_core/catalogs/basic/v1'
import { messageKeyOf, surfaceIdOf } from '@mishu/protocol'
import type { TranscriptEvent, UiMessage } from '@mishu/protocol'

export const CATALOG_ID = basicCatalog.id
export const MAX_MESSAGES_PER_CALL = 64
export const MAX_CALL_BYTES = 256 * 1024

const PER_MESSAGE: ValidationConfig = { ...RELAXED_VALIDATION, allowUnknownElements: false }
const END_OF_CALL: ValidationConfig = { ...STRICT_VALIDATION, allowOrphanComponents: true }

export interface SurfaceBatch {
  readonly surfaceId: string
  readonly messages: readonly UiMessage[]
}

export type Checked = { readonly ok: true; readonly surfaces: readonly SurfaceBatch[] } | { readonly ok: false; readonly text: string }

const reject = (text: string): Checked => ({ ok: false, text: `show_ui rejected, nothing was shown: ${text} Fix the call and send it again.` })

export function liveSurfaces(events: readonly TranscriptEvent[]): Map<string, UiMessage[]> {
  const live = new Map<string, UiMessage[]>()
  for (const event of events) {
    if (event.kind !== 'ui') continue
    for (const message of event.messages) {
      const key = messageKeyOf(message)
      if (key === 'deleteSurface') live.delete(event.surfaceId)
      else if (key === 'createSurface') live.set(event.surfaceId, [message])
      else live.set(event.surfaceId, [...(live.get(event.surfaceId) ?? []), message])
    }
  }
  return live
}

function pointerOf(index: number, key: string, path = ''): string {
  return `/messages/${String(index)}/${key}${path}`
}

function describe(error: unknown, where: string): string {
  if (error instanceof A2uiError) {
    const path = 'path' in error && typeof error.path === 'string' ? error.path : ''
    return `${error.code} at ${where}${path}: ${error.message}.`
  }
  return `INVALID_MESSAGE at ${where}: ${error instanceof Error ? error.message : String(error)}.`
}

function settle(processor: MessageProcessor, messages: readonly UiMessage[], config: ValidationConfig): void {
  processor.processMessages(messages as unknown as ProcessableMessagePayload, { validationConfig: config })
}

export function checkCall(history: ReadonlyMap<string, readonly UiMessage[]>, batch: readonly UiMessage[]): Checked {
  if (batch.length > MAX_MESSAGES_PER_CALL) return reject(`TOO_MANY_MESSAGES at /messages: ${String(batch.length)} messages, the limit is ${String(MAX_MESSAGES_PER_CALL)} per call.`)
  if (JSON.stringify(batch).length > MAX_CALL_BYTES) return reject(`PAYLOAD_TOO_LARGE at /messages: the limit is ${String(MAX_CALL_BYTES / 1024)} KiB per call.`)
  const processor = new MessageProcessor([basicCatalog])
  try {
    for (const messages of history.values()) settle(processor, messages, RELAXED_VALIDATION)
    const touched = new Map<string, UiMessage[]>()
    const before = new Map(history)
    for (const [index, message] of batch.entries()) {
      const key = messageKeyOf(message)
      if (key === undefined) return reject(`INVALID_MESSAGE at /messages/${String(index)}: no createSurface, updateComponents, updateDataModel or deleteSurface key.`)
      if (key === 'callRendererFunction' || key === 'agentFunctionResponse') {
        return reject(`INVALID_FUNCTION_CALL at /messages/${String(index)}/${key}: this client does not call renderer functions for the agent. Put functions inside component properties instead.`)
      }
      const surfaceId = surfaceIdOf(message)
      if (surfaceId === undefined) return reject(`INVALID_MESSAGE at ${pointerOf(index, key, '/surfaceId')}: surfaceId is required.`)
      const known = processor.model.surfacesMap.has(surfaceId)
      if (key !== 'createSurface' && !known) return reject(`UNKNOWN_SURFACE at ${pointerOf(index, key, '/surfaceId')}: no surface "${surfaceId}" is shown in this session. Send a createSurface first.`)
      try {
        settle(processor, [message], PER_MESSAGE)
      } catch (error) {
        return reject(describe(error, pointerOf(index, key)))
      }
      if (key === 'deleteSurface') {
        touched.delete(surfaceId)
        before.delete(surfaceId)
      } else touched.set(surfaceId, [...(touched.get(surfaceId) ?? []), message])
    }
    for (const [surfaceId, messages] of touched) {
      const strict = new MessageProcessor([basicCatalog])
      try {
        settle(strict, [...(before.get(surfaceId) ?? []), ...messages], END_OF_CALL)
      } catch (error) {
        return reject(describe(error, `surface "${surfaceId}"`))
      } finally {
        strict.dispose()
      }
    }
    const surfaces = batch.reduce<SurfaceBatch[]>((groups, message) => {
      const surfaceId = surfaceIdOf(message) ?? ''
      const at = groups.findIndex((group) => group.surfaceId === surfaceId)
      if (at < 0) return [...groups, { surfaceId, messages: [message] }]
      return groups.map((group, i) => (i === at ? { surfaceId, messages: [...group.messages, message] } : group))
    }, [])
    return { ok: true, surfaces }
  } finally {
    processor.dispose()
  }
}
