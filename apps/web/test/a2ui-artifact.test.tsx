import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { A2uiAction } from '@mishu/protocol'
import { createMockApi } from '../src/api/mock.ts'
import { artifactTitle, UNTITLED_ARTIFACT } from '../src/a2ui/artifact-title.ts'
import { SidePanel } from '../src/components/SidePanel.tsx'
import { BUILTIN_PANEL_TABS } from '../src/components/slots.tsx'
import { Transcript } from '../src/components/Transcript.tsx'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import type { ConversationState } from '../src/conversation/reducer.ts'
import { ApiProvider } from '../src/state/api-context.tsx'
import { ArtifactsProvider, useArtifactsState } from '../src/state/artifacts.tsx'
import { eventStream, NOW } from './fixtures.ts'

const CATALOG = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json'

const guide = [
  { id: 'root', component: 'Column', children: ['heading', 'body', 'name', 'send'] },
  { id: 'heading', component: 'Text', text: '# Interview guide' },
  { id: 'body', component: 'Text', text: 'Read this first' },
  { id: 'name', component: 'TextField', label: 'Your name', value: { '@path': '/name' } },
  { id: 'sendLabel', component: 'Text', text: 'Send' },
  { id: 'send', component: 'Button', child: 'sendLabel', action: { event: { name: 'guide', context: { name: { '@path': '/name' } } } } },
]

function created(surfaceId: string, placement?: 'inline' | 'panel') {
  return { kind: 'ui', surfaceId, ...(placement === undefined ? {} : { placement }), messages: [{ version: '1.0', createSurface: { surfaceId, catalogId: CATALOG, components: guide, dataModel: { name: '' } } }] }
}

function stateOf(bodies: Record<string, unknown>[], from: ConversationState = initialConversation, start = 0): ConversationState {
  const next = eventStream(start)
  return bodies.reduce((all, body) => conversationReducer(all, { type: 'event', event: next(body) }), from)
}

const synced = (state: ConversationState): ConversationState => conversationReducer(state, { type: 'synced' })

function Harness({ state, reveal, panelTab = 'core/artifact' }: { state: ConversationState; reveal: () => void; panelTab?: string }) {
  const artifacts = useArtifactsState({ sessionId: 's1', blocks: state.blocks, synced: state.synced, reveal })
  return (
    <ArtifactsProvider value={artifacts}>
      <Transcript onOpenSubagent={() => undefined} state={state} agent="claude" now={NOW} childOf={() => undefined} onOpenShells={() => undefined} sessionId="s1" />
      <SidePanel
        sessionId="s1"
        tabs={BUILTIN_PANEL_TABS}
        activeTab={panelTab}
        conversation={state}
        agent="claude"
        comms={{ sessionId: 's1', sessions: [], teams: [], messages: [] }}
        now={NOW}
        artifacts={artifacts}
        onSelectTab={() => undefined}
        onClose={() => undefined}
        onOpenSubagent={() => undefined}
      />
    </ArtifactsProvider>
  )
}

function mount(state: ConversationState, a2uiAction: (sessionId: string, action: A2uiAction) => Promise<{ ok: true }> = () => Promise.resolve({ ok: true })) {
  const reveal = vi.fn()
  const api = { ...createMockApi(), a2uiAction }
  const tree = (current: ConversationState) => (
    <ApiProvider api={api}>
      <Harness state={current} reveal={reveal} />
    </ApiProvider>
  )
  const result = render(tree(state))
  return { reveal, update: (next: ConversationState) => { result.rerender(tree(next)) } }
}

describe('the placement of a surface in the conversation state', () => {
  it('keeps the placement the creating event named and defaults to inline', () => {
    const state = stateOf([created('a', 'panel'), created('b'), created('c', 'inline')])

    expect(state.blocks.map((block) => block.type === 'ui' && [block.surfaceId, block.placement])).toEqual([['a', 'panel'], ['b', 'inline'], ['c', 'inline']])
  })

  it('keeps the placement when later events update or delete the surface, as a replay of the log does', () => {
    const update = { kind: 'ui', surfaceId: 'a', messages: [{ version: '1.0', updateDataModel: { surfaceId: 'a', path: '/name', value: 'x' } }] }
    const state = stateOf([created('a', 'panel'), update])

    expect(state.blocks[0]).toMatchObject({ type: 'ui', placement: 'panel', deleted: false })
    expect(state.blocks[0]?.type === 'ui' && state.blocks[0].messages).toHaveLength(2)
  })
})

describe('the title of an artifact', () => {
  it('takes the first heading, without Markdown marks', () => {
    expect(artifactTitle(stateOf([created('a')]).blocks.flatMap((block) => (block.type === 'ui' ? block.messages : [])))).toBe('Interview guide')
  })

  it('falls back to the first Text, then to a fixed name', () => {
    const text = [{ version: '1.0' as const, createSurface: { surfaceId: 'a', catalogId: CATALOG, components: [{ id: 'root', component: 'Text', text: '**Plain** words' }] } }]
    expect(artifactTitle(text)).toBe('Plain words')
    expect(artifactTitle([{ version: '1.0', createSurface: { surfaceId: 'a', catalogId: CATALOG } }])).toBe(UNTITLED_ARTIFACT)
  })
})

describe('a panel surface', () => {
  it('shows one compact card in the transcript and the whole surface in the side panel', async () => {
    mount(synced(stateOf([created('guide', 'panel')])))

    const card = await screen.findByTestId('artifact-card')
    expect(within(card).getByTestId('artifact-card-title').textContent).toBe('Interview guide')
    expect(within(card).getByTestId('artifact-open')).toBeTruthy()
    expect(screen.queryByTestId('a2ui-block')).toBeNull()
    const surface = await screen.findByTestId('artifact-surface')
    await waitFor(() => { expect(surface.querySelector('input[type="text"]')).not.toBeNull() })
    expect(screen.getByTestId('panel-tab-artifact')).toBeTruthy()
  })

  it('sends an action from the panel copy to the action route with its resolved context', async () => {
    const sent: [string, A2uiAction][] = []
    mount(synced(stateOf([created('guide', 'panel')])), (sessionId, action) => {
      sent.push([sessionId, action])
      return Promise.resolve({ ok: true })
    })
    const surface = await screen.findByTestId('artifact-surface')
    await waitFor(() => { expect(surface.querySelector('input[type="text"]')).not.toBeNull() })
    fireEvent.input(surface.querySelector('input[type="text"]') as HTMLInputElement, { target: { value: 'Ling' } })
    fireEvent.click(surface.querySelector('button') as HTMLButtonElement)

    await waitFor(() => { expect(sent).toEqual([['s1', { name: 'guide', surfaceId: 'guide', sourceComponentId: 'send', context: { name: 'Ling' } }]]) })
    await waitFor(() => { expect(screen.getByTestId('a2ui-status').textContent).toBe('Sent to the agent') })
  })

  it('follows later updates in place and empties when the surface is deleted', async () => {
    const first = synced(stateOf([created('guide', 'panel')]))
    const { update } = mount(first)
    await screen.findByTestId('artifact-surface')

    const changed = stateOf([{ kind: 'ui', surfaceId: 'guide', messages: [{ version: '1.0', updateComponents: { surfaceId: 'guide', components: [{ id: 'body', component: 'Text', text: 'Changed body' }] } }] }], first, 10)
    update(changed)
    await waitFor(() => { expect(screen.getByTestId('artifact-surface').textContent).toContain('Changed body') })
    expect(screen.getAllByTestId('artifact-surface')).toHaveLength(1)

    update(stateOf([{ kind: 'ui', surfaceId: 'guide', messages: [{ version: '1.0', deleteSurface: { surfaceId: 'guide' } }] }], changed, 20))
    await waitFor(() => { expect(screen.queryByTestId('artifact-surface')).toBeNull() })
    expect(screen.queryByTestId('artifact-card')).toBeNull()
    expect(screen.queryByTestId('panel-tab-artifact')).toBeNull()
  })

  it('lets the user switch between several panel surfaces and keeps what was typed in the hidden one', async () => {
    mount(synced(stateOf([created('first', 'panel'), created('second', 'panel')])))
    await waitFor(() => { expect(screen.getAllByTestId('artifact-surface')).toHaveLength(2) })
    const pages = () => screen.getAllByTestId('artifact-page')
    expect(pages().map((page) => page.hidden)).toEqual([true, false])
    await waitFor(() => { expect(pages()[0]?.querySelector('input[type="text"]')).not.toBeNull() })
    fireEvent.input(pages()[0]?.querySelector('input[type="text"]') as HTMLInputElement, { target: { value: 'kept' } })

    fireEvent.click(screen.getByTestId('artifact-switch-first'))

    expect(pages().map((page) => page.hidden)).toEqual([false, true])
    expect((pages()[0]?.querySelector('input[type="text"]') as HTMLInputElement).value).toBe('kept')
  })
})

describe('opening the side panel for a panel surface', () => {
  it('opens when a panel surface arrives after the log was replayed, not for the replay itself', async () => {
    const loading = stateOf([created('old', 'panel')])
    const { reveal, update } = mount(loading)
    update(synced(loading))
    const replayed = synced(loading)
    await screen.findByTestId('artifact-card')
    expect(reveal).not.toHaveBeenCalled()

    update(stateOf([created('fresh', 'panel')], replayed, 10))

    await waitFor(() => { expect(reveal).toHaveBeenCalledTimes(1) })
  })

  it('does not open for an inline surface', async () => {
    const replayed = synced(initialConversation)
    const { reveal, update } = mount(replayed)

    update(stateOf([created('form')], replayed, 10))

    await screen.findByTestId('a2ui-block')
    expect(reveal).not.toHaveBeenCalled()
  })
})

describe('moving an inline surface into the side panel', () => {
  it('swaps the inline copy for the card and renders the surface once, in the panel', async () => {
    const { reveal } = mount(synced(stateOf([created('form')])))
    await screen.findByTestId('a2ui-surface')
    expect(screen.queryByTestId('artifact-surface')).toBeNull()

    fireEvent.click(screen.getByTestId('a2ui-open-in-panel'))

    await waitFor(() => { expect(screen.getByTestId('artifact-card').getAttribute('data-surface-id')).toBe('form') })
    expect(screen.queryByTestId('a2ui-surface')).toBeNull()
    expect(screen.queryByTestId('a2ui-open-in-panel')).toBeNull()
    expect(await screen.findAllByTestId('artifact-surface')).toHaveLength(1)
    expect(reveal).toHaveBeenCalledTimes(1)
  })
})
