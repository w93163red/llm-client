import { describe, expect, it } from 'vitest'
import { A2uiActionRequest, describeAction, formatActionMessage, messageKeyOf, parseActionMessage, surfaceIdOf, TranscriptEvent, UiMessage } from '@mishu/protocol'
import type { A2uiAction, ActionSummary } from '@mishu/protocol'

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

  it('reads in the words the user saw when a summary is given, with no id and no raw value', () => {
    const summary: ActionSummary = { label: 'Send', fields: [{ label: 'Preference', value: 'B) Spaces' }, { label: 'Your name', value: 'Ling' }] }

    expect(describeAction(action, summary)).toEqual({ headline: 'Send', detail: 'Preference: B) Spaces, Your name: Ling' })
  })

  it('does not put a colon after a label that already ends in a question mark or a colon', () => {
    const fields = [{ label: 'Which one do you prefer?', value: 'Salad' }, { label: 'Note:', value: 'none' }, { label: 'Name', value: 'Ling' }]

    expect(describeAction(action, { label: 'Send', fields }).detail).toBe('Which one do you prefer? Salad, Note: none, Name: Ling')
  })

  it('shows a field with no label as its value alone and a missing button label as a plain headline', () => {
    expect(describeAction(action, { fields: [{ value: '4' }] })).toEqual({ headline: 'You answered', detail: '4' })
    expect(describeAction(action, { label: 'Send', fields: [] })).toEqual({ headline: 'Send', detail: '' })
  })

  it('falls back to the id text when the summary resolved nothing', () => {
    expect(describeAction(action, { fields: [] })).toEqual({ headline: 'You chose order in form', detail: 'name: Ling, flavour: m' })
  })

  it('clips a long summary detail', () => {
    const fields = Array.from({ length: 10 }, (_, index) => ({ label: `Field ${String(index)}`, value: 'x'.repeat(40) }))

    const { detail } = describeAction(action, { label: 'Send', fields })

    expect(detail).toHaveLength(120)
    expect(detail.endsWith('…')).toBe(true)
  })
})

describe('A2UI action request', () => {
  it('accepts the action alone and with a summary', () => {
    expect(A2uiActionRequest.safeParse(action).success).toBe(true)
    expect(A2uiActionRequest.parse({ ...action, summary: { label: 'Send', fields: [{ label: 'Name', value: 'Ling' }] } }).summary?.label).toBe('Send')
  })

  it('refuses a summary that is too long or has too many fields or an empty value', () => {
    const field = { label: 'Name', value: 'Ling' }

    expect(A2uiActionRequest.safeParse({ ...action, summary: { label: 'x'.repeat(201), fields: [] } }).success).toBe(false)
    expect(A2uiActionRequest.safeParse({ ...action, summary: { fields: Array.from({ length: 21 }, () => field) } }).success).toBe(false)
    expect(A2uiActionRequest.safeParse({ ...action, summary: { fields: [{ value: '' }] } }).success).toBe(false)
    expect(A2uiActionRequest.safeParse({ ...action, summary: { fields: [{ value: 'y'.repeat(201) }] } }).success).toBe(false)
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
