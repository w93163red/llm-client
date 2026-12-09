import { describe, expect, it } from 'vitest'
import { MessageProcessor } from '@a2ui/web_core'
import type { ActionPayload, ProcessableMessage } from '@a2ui/web_core'
import { basicCatalog } from '@a2ui/web_core/catalogs/basic/v1'
import { summarizeAction } from '../src/a2ui/summarize.ts'

const CATALOG = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json'

function surfaceOf(components: Record<string, unknown>[], dataModel: Record<string, unknown> = {}) {
  const processor = new MessageProcessor([basicCatalog], () => undefined)
  const messages = [{ version: '1.0', createSurface: { surfaceId: 'form', catalogId: CATALOG, components, dataModel } }] as ProcessableMessage[]
  processor.processMessages(messages)
  const surface = processor.getSurface('form')
  if (surface === undefined) throw new Error('the surface was not created')
  return surface
}

const payload = (context: Record<string, unknown>, sourceComponentId = 'send'): ActionPayload => ({ name: 'preference', surfaceId: 'form', sourceComponentId, timestamp: '2026-12-09T10:00:00.000Z', context })

const bound = (...keys: string[]) => ({ event: { name: 'preference', context: Object.fromEntries(keys.map((key) => [key, { '@path': `/${key}` }])) } })

const send = (...keys: string[]) => [
  { id: 'sendLabel', component: 'Text', text: 'Send' },
  { id: 'send', component: 'Button', child: 'sendLabel', action: bound(...keys) },
]

describe('the summary of an action in the words the user saw', () => {
  it('names the button, the picker label and the option label, not the id or the value', () => {
    const surface = surfaceOf([
      { id: 'root', component: 'Column', children: ['pick', 'send'] },
      { id: 'pick', component: 'ChoicePicker', label: 'Preference', options: [{ label: 'A) Tabs', value: 'tabs' }, { label: 'B) Spaces', value: 'spaces' }], value: { '@path': '/choice' } },
      ...send('choice'),
    ], { choice: ['spaces'] })

    expect(summarizeAction(surface, payload({ choice: ['spaces'] }))).toEqual({ label: 'Send', fields: [{ label: 'Preference', value: 'B) Spaces' }] })
  })

  it('covers a text field, a check box, a slider, a date input and a multiple choice, in the order of the context', () => {
    const surface = surfaceOf([
      { id: 'root', component: 'Column', children: ['who', 'agree', 'level', 'day', 'tags', 'send'] },
      { id: 'who', component: 'TextField', label: 'Your name', value: { '@path': '/who' } },
      { id: 'agree', component: 'CheckBox', label: 'I agree', value: { '@path': '/agree' } },
      { id: 'level', component: 'Slider', label: 'Level', max: 10, value: { '@path': '/level' } },
      { id: 'day', component: 'DateTimeInput', label: 'Day', enableDate: true, value: { '@path': '/day' } },
      { id: 'tags', component: 'ChoicePicker', label: 'Tags', variant: 'multipleSelection', options: [{ label: 'Red', value: 'r' }, { label: 'Blue', value: 'b' }], value: { '@path': '/tags' } },
      ...send('who', 'agree', 'level', 'day', 'tags'),
    ], { who: 'Ling', agree: true, level: 7, day: '2026-12-09', tags: ['r', 'b'] })

    expect(summarizeAction(surface, payload({ who: 'Ling', agree: true, level: 7, day: '2026-12-09', tags: ['r', 'b'] }))?.fields).toEqual([
      { label: 'Your name', value: 'Ling' },
      { label: 'I agree', value: 'Yes' },
      { label: 'Level', value: '7' },
      { label: 'Day', value: '2026-12-09' },
      { label: 'Tags', value: 'Red, Blue' },
    ])
  })

  it('reads a label that is bound to the data model', () => {
    const surface = surfaceOf([
      { id: 'root', component: 'Column', children: ['who', 'send'] },
      { id: 'who', component: 'TextField', label: { '@path': '/whoLabel' }, value: { '@path': '/who' } },
      ...send('who'),
    ], { whoLabel: 'Full name', who: 'Ling' })

    expect(summarizeAction(surface, payload({ who: 'Ling' }))?.fields).toEqual([{ label: 'Full name', value: 'Ling' }])
  })

  it('leaves out a value that is empty, bound to no input or a literal, and keeps the button label', () => {
    const surface = surfaceOf([
      { id: 'root', component: 'Column', children: ['who', 'send'] },
      { id: 'who', component: 'TextField', label: 'Your name', value: { '@path': '/who' } },
      { id: 'sendLabel', component: 'Text', text: 'Send' },
      { id: 'send', component: 'Button', child: 'sendLabel', action: { event: { name: 'preference', context: { who: { '@path': '/who' }, hidden: { '@path': '/hidden' }, fixed: 'yes' } } } },
    ], { who: '', hidden: 'secret' })

    expect(summarizeAction(surface, payload({ who: '', hidden: 'secret', fixed: 'yes' }))).toEqual({ label: 'Send', fields: [] })
  })

  it('has only the fields when the button child is not text, and nothing when nothing resolves', () => {
    const surface = surfaceOf([
      { id: 'root', component: 'Column', children: ['who', 'send'] },
      { id: 'who', component: 'TextField', label: 'Your name', value: { '@path': '/who' } },
      { id: 'icon', component: 'Icon', name: 'send' },
      { id: 'send', component: 'Button', child: 'icon', action: bound('who') },
    ], { who: 'Ling' })

    expect(summarizeAction(surface, payload({ who: 'Ling' }))).toEqual({ fields: [{ label: 'Your name', value: 'Ling' }] })
    expect(summarizeAction(surface, payload({ who: 'Ling' }, 'nobody'))).toBeUndefined()
    expect(summarizeAction(surfaceOf([{ id: 'root', component: 'Text', text: 'plain' }]), payload({}, 'root'))).toBeUndefined()
  })

  it('clips a long value to the size the server accepts', () => {
    const surface = surfaceOf([
      { id: 'root', component: 'Column', children: ['note', 'send'] },
      { id: 'note', component: 'TextField', label: 'Note', value: { '@path': '/note' } },
      ...send('note'),
    ], { note: 'n'.repeat(500) })

    const value = summarizeAction(surface, payload({ note: 'n'.repeat(500) }))?.fields[0]?.value

    expect(value).toHaveLength(200)
    expect(value?.endsWith('…')).toBe(true)
  })
})
