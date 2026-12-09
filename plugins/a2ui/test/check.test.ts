import { describe, expect, it } from 'vitest'
import { messageKeyOf } from '@mishu/protocol'
import type { UiMessage } from '@mishu/protocol'
import { basicCatalog } from '@a2ui/web_core/catalogs/basic/v1'
import { checkCall, liveSurfaces, MAX_MESSAGES_PER_CALL } from '../src/check.ts'
import { EXAMPLE_MESSAGES, SHOW_UI_DESCRIPTION } from '../src/description.ts'
import { components, create, FORM } from './helpers.ts'

const NO_HISTORY = new Map<string, UiMessage[]>()

function rejection(history: Map<string, UiMessage[]>, batch: UiMessage[]): string {
  const checked = checkCall(history, batch)
  if (checked.ok) throw new Error('expected the call to be rejected')
  return checked.text
}

describe('checkCall', () => {
  it('accepts a surface created with its components and groups the messages by surface', () => {
    const checked = checkCall(NO_HISTORY, [create('a', { components: FORM, dataModel: { choice: [], status: '' } }), create('b')])
    expect(checked.ok && checked.surfaces.map((s) => [s.surfaceId, s.messages.length])).toEqual([['a', 1], ['b', 1]])
  })

  it('accepts the example the tool description carries', () => {
    expect(checkCall(NO_HISTORY, EXAMPLE_MESSAGES as UiMessage[]).ok).toBe(true)
  })

  it('names the JSON pointer of a component property of the wrong type', () => {
    const text = rejection(NO_HISTORY, [create('a'), components('a', [{ id: 'root', component: 'Text', text: 5 }])])
    expect(text).toContain('/messages/1/updateComponents/components/0/text')
    expect(text).toContain('nothing was shown')
  })

  it('rejects a component the basic catalog does not have, at its pointer', () => {
    const text = rejection(NO_HISTORY, [create('a'), components('a', [{ id: 'root', component: 'Carousel' }])])
    expect(text).toContain('/messages/1/updateComponents/components/0/component')
  })

  it('rejects a function the catalog does not have', () => {
    const text = rejection(NO_HISTORY, [create('a'), components('a', [{ id: 'root', component: 'Text', text: { '@call': 'bogusFn', args: {} } }])])
    expect(text).toContain('bogusFn')
  })

  it('rejects a createSurface for a surface the session already shows', () => {
    const history = new Map([['a', [create('a')]]])
    expect(rejection(history, [create('a')])).toContain('already exists')
  })

  it('rejects an update, a data model change and a delete for a surface that is not shown', () => {
    for (const message of [components('zz', FORM), { version: '1.0', updateDataModel: { surfaceId: 'zz', path: '/x', value: 1 } }, { version: '1.0', deleteSurface: { surfaceId: 'zz' } }] as UiMessage[]) {
      expect(rejection(NO_HISTORY, [message])).toContain('UNKNOWN_SURFACE')
    }
  })

  it('lets a later call update a shown surface and recreate one it deleted', () => {
    const history = new Map([['a', [create('a', { components: FORM })]]])
    expect(checkCall(history, [{ version: '1.0', updateDataModel: { surfaceId: 'a', path: '/status', value: 'ok' } }]).ok).toBe(true)
    expect(checkCall(history, [{ version: '1.0', deleteSurface: { surfaceId: 'a' } }, create('a')]).ok).toBe(true)
  })

  it('rejects a call that leaves a reference to a component that does not exist', () => {
    const text = rejection(NO_HISTORY, [create('a'), components('a', [{ id: 'root', component: 'Column', children: ['missing'] }])])
    expect(text).toContain('missing')
    expect(text).toContain('surface "a"')
  })

  it('rejects a bad JSON Pointer in a data model update, at its pointer', () => {
    const text = rejection(NO_HISTORY, [create('a'), { version: '1.0', updateDataModel: { surfaceId: 'a', path: 'bad', value: 1 } }])
    expect(text).toContain('/messages/1/updateDataModel/path')
  })

  it('refuses an agent-called renderer function with INVALID_FUNCTION_CALL', () => {
    const text = rejection(NO_HISTORY, [{ version: '1.0', callRendererFunction: { surfaceId: 'a', functionCallId: 'f1', call: '@call' } }])
    expect(text).toContain('INVALID_FUNCTION_CALL')
    expect(rejection(NO_HISTORY, [{ version: '1.0', agentFunctionResponse: { surfaceId: 'a' } }])).toContain('INVALID_FUNCTION_CALL')
  })

  it('rejects a message with no known key and a call with too many messages', () => {
    expect(rejection(NO_HISTORY, [{ version: '1.0', render: {} }])).toContain('/messages/0')
    const many = Array.from({ length: MAX_MESSAGES_PER_CALL + 1 }, (_, i) => create(`s${String(i)}`))
    expect(rejection(NO_HISTORY, many)).toContain('TOO_MANY_MESSAGES')
  })
})

describe('liveSurfaces', () => {
  const event = (seq: number, surfaceId: string, messages: UiMessage[]) => ({ seq, ts: '2026-12-09T10:00:00.000Z', kind: 'ui' as const, surfaceId, messages })

  it('keeps the messages of a shown surface and drops a deleted one', () => {
    const live = liveSurfaces([
      event(1, 'a', [create('a')]),
      event(2, 'a', [components('a', FORM)]),
      event(3, 'b', [create('b')]),
      event(4, 'b', [{ version: '1.0', deleteSurface: { surfaceId: 'b' } }]),
    ])
    expect([...live.keys()]).toEqual(['a'])
    expect(live.get('a')?.map(messageKeyOf)).toEqual(['createSurface', 'updateComponents'])
  })

  it('starts over when a deleted surface is created again', () => {
    const live = liveSurfaces([event(1, 'a', [create('a'), components('a', FORM)]), event(2, 'a', [{ version: '1.0', deleteSurface: { surfaceId: 'a' } }]), event(3, 'a', [create('a')])])
    expect(live.get('a')?.map(messageKeyOf)).toEqual(['createSurface'])
  })
})

describe('the tool description', () => {
  it('names every component of the basic catalog and no other', () => {
    const section = SHOW_UI_DESCRIPTION.slice(SHOW_UI_DESCRIPTION.indexOf('Components, each'), SHOW_UI_DESCRIPTION.indexOf('Data binding'))
    const named = [...section.matchAll(/\b([A-Z][A-Za-z]+) \{/g)].map((m) => m[1])
    expect(new Set(named)).toEqual(new Set(basicCatalog.components.keys()))
  })

  it('names every function of the basic catalog', () => {
    for (const name of [...basicCatalog.functions.keys()].filter((key) => !key.startsWith('@'))) expect(SHOW_UI_DESCRIPTION).toContain(name)
  })
})
