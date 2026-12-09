import { describe, expect, it } from 'vitest'
import { describeAction, formatActionMessage, messageKeyOf, parseActionMessage, surfaceIdOf, TranscriptEvent, UiMessage } from '@mishu/protocol'
import type { A2uiAction } from '@mishu/protocol'

const action: A2uiAction = { name: 'order', surfaceId: 'form', sourceComponentId: 'send', context: { name: 'Ling', flavour: ['m'] } }

describe('A2UI action message', () => {
  it('round-trips through the fenced block', () => {
    expect(parseActionMessage(formatActionMessage(action))).toEqual(action)
  })

  it('survives a name, a surface and a context that hold a fence', () => {
    const tricky: A2uiAction = { ...action, name: 'x\n```json\ny', context: { note: 'a\n```json\n{"name":"x"}\n```\nb' } }
    expect(parseActionMessage(formatActionMessage(tricky))).toEqual(tricky)
  })

  it('does not parse an ordinary user message', () => {
    expect(parseActionMessage('hello')).toBeUndefined()
    expect(parseActionMessage('The user acted on the interactive UI you showed with show_ui.\nno fence')).toBeUndefined()
  })

  it('says which action, on which surface, in one line and the context apart', () => {
    expect(describeAction(action)).toEqual({ headline: 'You chose order in form', detail: 'name: Ling, flavour: m' })
  })
})

describe('ui transcript event', () => {
  const base = { seq: 3, ts: '2026-12-09T10:00:00.000Z', kind: 'ui', surfaceId: 'form' }

  it('parses a batch of v1.0 messages', () => {
    const messages = [{ version: '1.0', createSurface: { surfaceId: 'form', catalogId: 'c' } }]
    expect(TranscriptEvent.parse({ ...base, messages })).toEqual({ ...base, messages })
  })

  it('rejects an empty batch and a message of another version', () => {
    expect(TranscriptEvent.safeParse({ ...base, messages: [] }).success).toBe(false)
    expect(UiMessage.safeParse({ version: '0.9', createSurface: {} }).success).toBe(false)
  })

  it('finds the key and the surface of a message', () => {
    const message = UiMessage.parse({ version: '1.0', updateDataModel: { surfaceId: 'form', path: '/a', value: 1 } })
    expect(messageKeyOf(message)).toBe('updateDataModel')
    expect(surfaceIdOf(message)).toBe('form')
    expect(surfaceIdOf(UiMessage.parse({ version: '1.0' }))).toBeUndefined()
  })
})
