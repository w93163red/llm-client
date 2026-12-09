import { render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { UnsentMessage, formatActionMessage } from '@mishu/protocol'
import { createMockApi } from '../src/api/mock.ts'
import { QueuedMessages } from '../src/components/QueuedMessages.tsx'
import { Transcript } from '../src/components/Transcript.tsx'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import type { ConversationState } from '../src/conversation/reducer.ts'
import { ApiProvider } from '../src/state/api-context.tsx'
import { eventStream, NOW } from './fixtures.ts'

const CATALOG = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json'
const ACTION = { name: 'order', surfaceId: 'form', sourceComponentId: 'send', context: { name: 'Ling', flavour: ['m'] } }
const SUMMARY = { label: 'Order now', fields: [{ label: 'Your name', value: 'Ling' }, { label: 'Flavour', value: 'Mint' }] }

function stateOf(bodies: Record<string, unknown>[], from: ConversationState = initialConversation, start = 0): ConversationState {
  const next = eventStream(start)
  return bodies.reduce((all, body) => conversationReducer(all, { type: 'event', event: next(body) }), from)
}

const surfaceEvents = [
  { kind: 'ui', surfaceId: 'form', messages: [{ version: '1.0', createSurface: { surfaceId: 'form', catalogId: CATALOG } }] },
  {
    kind: 'ui',
    surfaceId: 'form',
    messages: [{ version: '1.0', updateComponents: { surfaceId: 'form', components: [{ id: 'root', component: 'Text', text: 'Pick a flavour' }] } }],
  },
]

const transcript = (state: ConversationState) => (
  <ApiProvider api={createMockApi()}>
    <Transcript onOpenSubagent={() => undefined} state={state} agent="claude" now={NOW} childOf={() => undefined} onOpenShells={() => undefined} sessionId="s1" />
  </ApiProvider>
)

describe('the message the user sends by acting on a surface', () => {
  it('shows a compact muted line with the headline and the detail, not a bubble with the JSON', () => {
    render(transcript(stateOf([{ kind: 'user', id: 'u1', text: formatActionMessage(ACTION), origin: 'a2ui', images: [] }])))

    const line = screen.getByTestId('a2ui-action-line')
    expect(line.textContent).toContain('You chose order in form')
    expect(line.textContent).toContain('name: Ling, flavour: m')
    expect(screen.queryByTestId('user-bubble')).toBeNull()
    expect(document.body.textContent).not.toContain('sourceComponentId')
  })

  it('reads in the words the user saw when the stored message carries a summary, without the ids', () => {
    render(transcript(stateOf([{ kind: 'user', id: 'u1', text: formatActionMessage(ACTION), origin: 'a2ui', actionSummary: SUMMARY, images: [] }])))

    const line = screen.getByTestId('a2ui-action-line')
    expect(line.textContent).toContain('Order now')
    expect(line.textContent).toContain('Your name: Ling, Flavour: Mint')
    expect(line.textContent).not.toContain('order in form')
    expect(line.textContent).not.toContain('flavour: m')
  })

  it('offers no message actions on that line', () => {
    const { container } = render(transcript(stateOf([{ kind: 'user', id: 'u1', text: formatActionMessage(ACTION), origin: 'a2ui', images: [] }])))

    expect(container.querySelector('[data-bar-host]')).toBeNull()
    expect(screen.queryAllByRole('button')).toHaveLength(0)
  })

  it('falls back to the plain bubble when the text is not an action message', () => {
    render(transcript(stateOf([{ kind: 'user', id: 'u1', text: 'plain words', origin: 'a2ui', images: [] }])))

    expect(screen.queryByTestId('a2ui-action-line')).toBeNull()
    expect(screen.getByTestId('user-bubble').textContent).toBe('plain words')
  })

  it('keeps a user message without an origin as a bubble even when its text looks like an action', () => {
    render(transcript(stateOf([{ kind: 'user', id: 'u1', text: formatActionMessage(ACTION), images: [] }])))

    expect(screen.queryByTestId('a2ui-action-line')).toBeNull()
    expect(screen.getByTestId('user-bubble')).toBeTruthy()
  })
})

describe('a surface in the transcript', () => {
  it('loads on demand between the messages around it and stays the same element while it grows', async () => {
    const before = stateOf([{ kind: 'assistant', messageId: 'a', text: 'Choose' }, surfaceEvents[0] as Record<string, unknown>, surfaceEvents[1] as Record<string, unknown>])
    const { rerender } = render(transcript(before))

    expect(screen.getByTestId('a2ui-pending')).toBeTruthy()
    const surface = await screen.findByTestId('a2ui-surface')
    await waitFor(() => { expect(surface.textContent).toContain('Pick a flavour') })
    expect(screen.getByTestId('assistant-text').compareDocumentPosition(screen.getByTestId('a2ui-block')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    const after = stateOf([
      { kind: 'ui', surfaceId: 'form', messages: [{ version: '1.0', updateComponents: { surfaceId: 'form', components: [{ id: 'root', component: 'Text', text: 'Pick again' }] } }] },
      { kind: 'assistant', messageId: 'b', text: 'Thanks' },
    ], before, 3)
    rerender(transcript(after))

    await waitFor(() => { expect(surface.textContent).toContain('Pick again') })
    expect(screen.getByTestId('a2ui-surface')).toBe(surface)
    expect(screen.getAllByTestId('assistant-text')).toHaveLength(2)
  })

  it('shows nothing for a deleted surface', async () => {
    const live = stateOf(surfaceEvents)
    const { rerender } = render(transcript(live))
    await screen.findByTestId('a2ui-surface')

    rerender(transcript(stateOf([{ kind: 'ui', surfaceId: 'form', messages: [{ version: '1.0', deleteSurface: { surfaceId: 'form' } }] }], live, 2)))

    await waitFor(() => { expect(screen.queryByTestId('a2ui-block')).toBeNull() })
  })
})

describe('the queued message list', () => {
  const queued = (id: string, text: string, over: Partial<UnsentMessage> = {}) => UnsentMessage.parse({ id, text, images: [], at: '2026-11-26T10:00:00.000Z', ...over })
  const list = (messages: UnsentMessage[]) => render(<QueuedMessages messages={messages} onEdit={() => Promise.resolve()} onRemove={() => Promise.resolve()} paused={false} onResume={() => Promise.resolve()} />)

  it('shows the compact line for a queued action instead of the raw text', () => {
    list([queued('q1', formatActionMessage(ACTION), { origin: 'a2ui' }), queued('q2', 'a normal message')])

    expect(screen.getAllByTestId('queued-text').map((text) => text.textContent)).toEqual(['You chose order in form: name: Ling, flavour: m', 'a normal message'])
  })

  it('shows the button label and the fields the user saw for a queued action that carries a summary', () => {
    list([queued('q1', formatActionMessage(ACTION), { origin: 'a2ui', actionSummary: SUMMARY })])

    expect(screen.getByTestId('queued-text').textContent).toBe('Order now: Your name: Ling, Flavour: Mint')
  })

  it('offers Remove but not Edit on a queued action, and both on a normal message', () => {
    list([queued('q1', formatActionMessage(ACTION), { origin: 'a2ui' }), queued('q2', 'a normal message')])

    expect(screen.getAllByTestId('queued-remove')).toHaveLength(2)
    expect(screen.getAllByTestId('queued-edit')).toHaveLength(1)
  })

  it('shows the raw text when a queued a2ui message does not parse', () => {
    list([queued('q1', 'not an action', { origin: 'a2ui' })])

    expect(screen.getByTestId('queued-text').textContent).toBe('not an action')
  })
})
