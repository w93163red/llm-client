import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Epoch, formatCursor, parseCursor } from '@mishu/protocol'
import type { TranscriptEvent } from '@mishu/protocol'
import { createMockLayout } from '../src/api/mock-layout.ts'
import { createMockApi } from '../src/api/mock.ts'
import type { Api, EventStreamHandlers } from '../src/api/client.ts'
import { App } from '../src/components/App.tsx'
import { memoryStorage, eventStream } from './fixtures.ts'
import { fakeBoxes } from './layout-fakes.ts'

const CATALOG = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json'
const EPOCH = Epoch.parse('aaaaaaaa')

function artifact(surfaceId: string) {
  const components = [{ id: 'root', component: 'Text', text: surfaceId }]
  return { kind: 'ui', surfaceId, placement: 'panel', messages: [{ version: '1.0', createSurface: { surfaceId, catalogId: CATALOG, components, dataModel: {} } }] }
}

function scriptedEvents(api: Api, scripts: Record<string, Record<string, unknown>[]>) {
  const logs = new Map<string, TranscriptEvent[]>()
  const live = new Map<string, Set<EventStreamHandlers>>()
  const next = eventStream()
  for (const [id, bodies] of Object.entries(scripts)) logs.set(id, bodies.map((body) => next(body)))
  const deliver = (handlers: EventStreamHandlers, event: TranscriptEvent) => {
    handlers.onEvent(event)
    handlers.onCursor(formatCursor({ epoch: EPOCH, seq: event.seq }))
  }
  const openEvents: Api['openEvents'] = (id, handlers, after) => {
    let open = true
    queueMicrotask(() => {
      if (!open) return
      const cursor = after === undefined ? null : parseCursor(after)
      for (const event of logs.get(id) ?? []) if (cursor === null || event.seq > cursor.seq) deliver(handlers, event)
      handlers.onSynced()
      live.set(id, (live.get(id) ?? new Set()).add(handlers))
    })
    return () => {
      open = false
      live.get(id)?.delete(handlers)
    }
  }
  const append = (id: string, body: Record<string, unknown>) => {
    logs.set(id, [...(logs.get(id) ?? []), next(body)])
  }
  const push = (id: string, body: Record<string, unknown>) => {
    const event = next(body)
    logs.set(id, [...(logs.get(id) ?? []), event])
    for (const handlers of live.get(id) ?? []) deliver(handlers, event)
  }
  return { api: { ...api, openEvents }, push, append }
}

const hello = [{ kind: 'user', id: 'u1', text: 'hi', images: [] }, { kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } }]
const withArtifact = [...hello, artifact('report')]

function world(layout = createMockLayout()) {
  const fake = scriptedEvents({ ...createMockApi(), layout }, { 's-jitter': withArtifact, 's-vitest': hello })
  return { ...fake, layout }
}

const sidebarOpen = () => screen.queryByLabelText('Show sidebar') === null
const panel = () => screen.queryByTestId('side-panel')

async function open(api: Api, hash = '#/sessions/s-jitter') {
  window.location.hash = hash
  const view = render(<App api={api} />)
  await screen.findAllByTestId('session-row')
  await settle()
  return view
}

async function settle() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
}

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage())
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.location.hash = ''
})

describe('the sidebar and side panel keep the way the user left them', () => {
  it('start open on a fresh install', async () => {
    await open(world().api)
    expect(sidebarOpen()).toBe(true)
    expect(panel()).not.toBeNull()
  })

  it('stay closed when the app is mounted again, as after a reload', async () => {
    const { api } = world()
    const first = await open(api)
    fireEvent.click(screen.getByLabelText('Hide sidebar'))
    fireEvent.click(screen.getByLabelText('Close side panel'))
    expect(sidebarOpen()).toBe(false)
    expect(panel()).toBeNull()
    await settle()
    first.unmount()

    await open(api)
    expect(sidebarOpen()).toBe(false)
    expect(panel()).toBeNull()
    expect(screen.getByLabelText('Show sidebar')).toBeTruthy()
    expect(screen.getByLabelText('Show side panel')).toBeTruthy()
  })

  it('open again after the user shows them, and stay open after a reload', async () => {
    const { api } = world()
    const first = await open(api)
    fireEvent.click(screen.getByLabelText('Close side panel'))
    fireEvent.click(screen.getByLabelText('Show side panel'))
    await settle()
    first.unmount()
    await open(api)
    expect(panel()).not.toBeNull()
  })

  it('keep a closed side panel closed across session A, session B and back to A that holds an artifact', async () => {
    const { api } = world()
    await open(api)
    fireEvent.click(screen.getByLabelText('Close side panel'))
    await settle()

    window.location.hash = '#/sessions/s-vitest'
    await settle()
    expect(panel()).toBeNull()
    window.location.hash = '#/sessions/s-jitter'
    await settle()
    expect(panel()).toBeNull()
    window.location.hash = '#/sessions/s-vitest'
    await settle()
    window.location.hash = '#/sessions/s-jitter'
    await settle()
    expect(panel()).toBeNull()
  })

  it('keep a closed side panel closed across the Plugins page and back', async () => {
    const { api } = world()
    await open(api)
    fireEvent.click(screen.getByLabelText('Close side panel'))
    await settle()
    window.location.hash = '#/plugins'
    await screen.findByTestId('plugins-page')
    window.location.hash = '#/sessions/s-jitter'
    await settle()
    expect(panel()).toBeNull()
    expect(sidebarOpen()).toBe(true)
  })

  it('keep both closed across Settings and back', async () => {
    const { api } = world()
    await open(api)
    fireEvent.click(screen.getByLabelText('Hide sidebar'))
    fireEvent.click(screen.getByLabelText('Close side panel'))
    fireEvent.click(screen.getByLabelText('Settings'))
    await screen.findByTestId('settings')
    fireEvent.keyDown(document, { key: 'Escape' })
    await settle()
    expect(sidebarOpen()).toBe(false)
    expect(panel()).toBeNull()
  })

  it('open the side panel when an artifact arrives live in the session being viewed', async () => {
    const fake = world()
    await open(fake.api, '#/sessions/s-vitest')
    fireEvent.click(screen.getByLabelText('Close side panel'))
    await settle()
    expect(panel()).toBeNull()
    act(() => { fake.push('s-vitest', artifact('fresh')) })
    await waitFor(() => { expect(panel()).not.toBeNull() })
  })

  it('open the side panel for a live artifact after a cached session came back', async () => {
    const fake = world()
    await open(fake.api, '#/sessions/s-vitest')
    window.location.hash = '#/sessions/s-jitter'
    await settle()
    window.location.hash = '#/sessions/s-vitest'
    await settle()
    fireEvent.click(screen.getByLabelText('Close side panel'))
    await settle()
    act(() => { fake.push('s-vitest', artifact('fresh')) })
    await waitFor(() => { expect(panel()).not.toBeNull() })
  })

  it('keep a closed side panel closed when the cached session comes back with an artifact made while it was away', async () => {
    const fake = world()
    await open(fake.api, '#/sessions/s-vitest')
    fireEvent.click(screen.getByLabelText('Close side panel'))
    await settle()
    window.location.hash = '#/sessions/s-jitter'
    await settle()
    fake.append('s-vitest', artifact('made-away'))
    window.location.hash = '#/sessions/s-vitest'
    await settle()
    expect(panel()).toBeNull()
  })

  it('do not open the side panel for an artifact that was already in the log of a session opened after a reload', async () => {
    const { api, layout } = world()
    await layout.setShown('panel', false)
    await open(api)
    await settle()
    expect(panel()).toBeNull()
  })
})

describe('a sidebar that floats over a narrow window', () => {
  it('closes after New session without changing the choice saved for a wide window', async () => {
    const boxes = fakeBoxes()
    try {
      const { api, layout } = world()
      const setShown = vi.spyOn(layout, 'setShown')
      await open(api)
      const root = screen.getByRole('complementary', { name: 'Sessions' }).parentElement as HTMLElement
      act(() => { boxes.set(root, { width: 500, height: 800 }) })
      await waitFor(() => { expect(root.hasAttribute('data-sidebar-overlay')).toBe(true) })

      fireEvent.click(screen.getAllByRole('button', { name: 'New session' })[0] as HTMLElement)
      await waitFor(() => { expect(sidebarOpen()).toBe(false) })
      expect(setShown).not.toHaveBeenCalledWith('sidebar', false)

      act(() => { boxes.set(root, { width: 1400, height: 800 }) })
      await waitFor(() => { expect(sidebarOpen()).toBe(true) })
    } finally {
      boxes.restore()
    }
  })
})
