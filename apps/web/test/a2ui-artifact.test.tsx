import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { A2uiAction } from '@mishu/protocol'
import { createMockApi } from '../src/api/mock.ts'
import { artifactTitle, UNTITLED_ARTIFACT } from '../src/a2ui/artifact-title.ts'
import { SidePanel } from '../src/components/SidePanel.tsx'
import { BUILTIN_PANEL_TABS } from '../src/components/slots.tsx'
import { Transcript } from '../src/components/Transcript.tsx'
import type { ConversationView, UiItem } from '../src/conversation/items.ts'
import { initialConversation } from '../src/conversation/reducer.ts'
import { ApiProvider } from '../src/state/api-context.tsx'
import { ArtifactsProvider, useArtifactsState } from '../src/state/artifacts.tsx'
import { EMPTY_VIEW, viewOfBodies } from './conversation-view.ts'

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

const stateOf = (bodies: Record<string, unknown>[]): ConversationView => viewOfBodies(bodies, { synced: false })

const synced = (bodies: Record<string, unknown>[]): ConversationView => viewOfBodies(bodies)

function Harness({ state, reveal, panelTab = 'core/artifact' }: { state: ConversationView; reveal: () => void; panelTab?: string }) {
  const artifacts = useArtifactsState({ sessionId: 's1', blocks: state.items.filter((item): item is UiItem => item.type === 'ui'), synced: state.synced, syncs: state.syncs, reveal })
  return (
    <ArtifactsProvider value={artifacts}>
      <Transcript onOpenSubagent={() => undefined} state={state} agent="claude" childOf={() => undefined} onOpenShells={() => undefined} sessionId="s1" />
      <SidePanel
        sessionId="s1"
        tabs={BUILTIN_PANEL_TABS}
        activeTab={panelTab}
        conversation={initialConversation}
        agent="claude"
        comms={{ sessionId: 's1', sessions: [], teams: [], messages: [] }}
        artifacts={artifacts}
        onSelectTab={() => undefined}
        onClose={() => undefined}
        onOpenSubagent={() => undefined}
      />
    </ArtifactsProvider>
  )
}

function mount(state: ConversationView, a2uiAction: (sessionId: string, action: A2uiAction) => Promise<{ ok: true }> = () => Promise.resolve({ ok: true })) {
  const reveal = vi.fn()
  const api = { ...createMockApi(), a2uiAction }
  const tree = (current: ConversationView) => (
    <ApiProvider api={api}>
      <Harness state={current} reveal={reveal} />
    </ApiProvider>
  )
  const result = render(tree(state))
  return { reveal, update: (next: ConversationView) => { result.rerender(tree(next)) } }
}

describe('the placement of a surface in the conversation state', () => {
  it('keeps the placement the creating event named and defaults to inline', () => {
    const state = stateOf([created('a', 'panel'), created('b'), created('c', 'inline')])

    expect(state.items.map((block) => block.type === 'ui' && [block.surfaceId, block.placement])).toEqual([['a', 'panel'], ['b', 'inline'], ['c', 'inline']])
  })

  it('keeps the placement when later events update or delete the surface, as a replay of the log does', () => {
    const update = { kind: 'ui', surfaceId: 'a', messages: [{ version: '1.0', updateDataModel: { surfaceId: 'a', path: '/name', value: 'x' } }] }
    const state = stateOf([created('a', 'panel'), update])

    expect(state.items[0]).toMatchObject({ type: 'ui', placement: 'panel', deleted: false })
    expect(state.items[0]?.type === 'ui' && state.items[0].messages).toHaveLength(2)
  })
})

describe('the title of an artifact', () => {
  it('takes the first heading, without Markdown marks', () => {
    expect(artifactTitle(stateOf([created('a')]).items.flatMap((block) => (block.type === 'ui' ? block.messages : [])))).toBe('Interview guide')
  })

  it('falls back to the first Text, then to a fixed name', () => {
    const text = [{ version: '1.0' as const, createSurface: { surfaceId: 'a', catalogId: CATALOG, components: [{ id: 'root', component: 'Text', text: '**Plain** words' }] } }]
    expect(artifactTitle(text)).toBe('Plain words')
    expect(artifactTitle([{ version: '1.0', createSurface: { surfaceId: 'a', catalogId: CATALOG } }])).toBe(UNTITLED_ARTIFACT)
  })
})

describe('a panel surface', () => {
  it('shows one compact card in the transcript and the whole surface in the side panel', async () => {
    mount(synced([created('guide', 'panel')]))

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
    mount(synced([created('guide', 'panel')]), (sessionId, action) => {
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
    const base = [created('guide', 'panel')]
    const { update } = mount(synced(base))
    await screen.findByTestId('artifact-surface')

    const change = { kind: 'ui', surfaceId: 'guide', messages: [{ version: '1.0', updateComponents: { surfaceId: 'guide', components: [{ id: 'body', component: 'Text', text: 'Changed body' }] } }] }
    update(synced([...base, change]))
    await waitFor(() => { expect(screen.getByTestId('artifact-surface').textContent).toContain('Changed body') })
    expect(screen.getAllByTestId('artifact-surface')).toHaveLength(1)

    update(synced([...base, change, { kind: 'ui', surfaceId: 'guide', messages: [{ version: '1.0', deleteSurface: { surfaceId: 'guide' } }] }]))
    await waitFor(() => { expect(screen.queryByTestId('artifact-surface')).toBeNull() })
    expect(screen.queryByTestId('artifact-card')).toBeNull()
    expect(screen.queryByTestId('panel-tab-artifact')).toBeNull()
  })

  it('lets the user switch between several panel surfaces and keeps what was typed in the hidden one', async () => {
    mount(synced([created('first', 'panel'), created('second', 'panel')]))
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
    const { reveal, update } = mount(stateOf([created('old', 'panel')]))
    update(synced([created('old', 'panel')]))
    await screen.findByTestId('artifact-card')
    expect(reveal).not.toHaveBeenCalled()

    update(synced([created('old', 'panel'), created('fresh', 'panel')]))

    await waitFor(() => { expect(reveal).toHaveBeenCalledTimes(1) })
  })

  it('does not open for an inline surface', async () => {
    const { reveal, update } = mount(EMPTY_VIEW)

    update(synced([created('form')]))

    await screen.findByTestId('a2ui-block')
    expect(reveal).not.toHaveBeenCalled()
  })
})

describe('moving an inline surface into the side panel', () => {
  it('swaps the inline copy for the card and renders the surface once, in the panel', async () => {
    const { reveal } = mount(synced([created('form')]))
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
