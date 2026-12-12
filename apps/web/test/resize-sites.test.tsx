import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ClientHostContext } from '@mishu/plugin-client'
import type { LayoutId, LayoutSizes } from '@mishu/protocol'
import { createMockApi } from '../src/api/mock.ts'
import type { Api } from '../src/api/client.ts'
import { ActiveList } from '../src/components/ActiveList.tsx'
import { App } from '../src/components/App.tsx'
import { AppFrame } from '../src/components/AppFrame.tsx'
import { SettingsDialog } from '../src/components/settings/SettingsDialog.tsx'
import { SourcePeek } from '../src/components/SourcePeek.tsx'
import { TerminalPanel } from '../src/components/TerminalPanel.tsx'
import { clientHost } from '../src/plugins/host.ts'
import { ApiProvider } from '../src/state/api-context.tsx'
import { LayoutProvider } from '../src/state/layout.tsx'
import { cssRule, fakeBoxes, recordingLayout } from './layout-fakes.ts'
import type { Write } from './layout-fakes.ts'
import { memoryStorage } from './fixtures.ts'
import client from '../../../plugins/paper-pipeline/src/client/index.tsx'

vi.mock('../src/components/TerminalView.tsx', () => ({ TerminalView: () => <div data-testid="fake-screen" /> }))

let boxes: ReturnType<typeof fakeBoxes>
beforeEach(() => {
  boxes = fakeBoxes()
  vi.stubGlobal('localStorage', memoryStorage())
  Element.prototype.scrollIntoView = vi.fn()
  window.location.hash = '#/sessions/s-jitter'
})
afterEach(() => {
  boxes.restore()
  window.location.hash = ''
})

const handleOf = (id: LayoutId) => {
  const found = document.querySelector<HTMLElement>(`[data-resize-id="${id}"]`)
  if (found === null) throw new Error(`no handle for ${id}`)
  return found
}
const has = (id: LayoutId) => document.querySelector(`[data-resize-id="${id}"]`) !== null

function drag(handle: HTMLElement, axis: 'clientX' | 'clientY', from: number, to: number) {
  fireEvent.pointerDown(handle, { button: 0, pointerId: 1, [axis]: from })
  fireEvent.pointerMove(handle, { pointerId: 1, [axis]: to })
}
function release(handle: HTMLElement, axis: 'clientX' | 'clientY', at: number) {
  fireEvent.pointerUp(handle, { pointerId: 1, [axis]: at })
}
const loaded = async () => { await act(async () => { await Promise.resolve() }) }
const writesAfterSettle = async (fake: { writes: Write[] }, expected: Write[]) => { await waitFor(() => { expect(fake.writes).toEqual(expected) }) }

describe('the sidebar and panel handles', () => {
  const noop = () => undefined
  function frame(fake: ReturnType<typeof recordingLayout>, over: { sidebarOpen?: boolean; panelShown?: boolean; closeSidebar?: () => void; closePanel?: () => void } = {}) {
    const view = render(
      <LayoutProvider api={fake.api}>
        <AppFrame sidebarOpen={over.sidebarOpen ?? true} panelShown={over.panelShown ?? true} onSidebarDocked={() => undefined} onCloseSidebar={over.closeSidebar ?? noop} onClosePanel={over.closePanel ?? noop}>
          <main />
        </AppFrame>
      </LayoutProvider>,
    )
    const root = view.container.firstElementChild as HTMLElement
    return { view, root }
  }
  const width = (root: HTMLElement, name: '--sidebar-w' | '--panel-w' | '--sidebar-col' | '--panel-col') => root.style.getPropertyValue(name)

  it('is hidden until the saved sizes load, then shows them', async () => {
    const fake = recordingLayout({ sidebar: 320, panel: 500 })
    const { root } = frame(fake)
    expect(root.className).toMatch(/pending/)
    await waitFor(() => { expect(root.className).not.toMatch(/pending/) })
    expect(width(root, '--sidebar-w')).toBe('320px')
    expect(width(root, '--panel-w')).toBe('500px')
  })

  it('has a labelled separator for each pane, only while that pane is shown', () => {
    const fake = recordingLayout()
    const { view } = frame(fake)
    expect(screen.getByRole('separator', { name: 'Resize sessions sidebar' })).toBe(handleOf('sidebar'))
    expect(screen.getByRole('separator', { name: 'Resize side panel' })).toBe(handleOf('panel'))
    view.unmount()
    frame(fake, { sidebarOpen: false, panelShown: false })
    expect(has('sidebar')).toBe(false)
    expect(has('panel')).toBe(false)
  })

  it('takes a closed pane to 0 and gives it back at its saved width', async () => {
    const fake = recordingLayout({ sidebar: 300 })
    const { view, root } = frame(fake, { sidebarOpen: false })
    await waitFor(() => { expect(root.className).not.toMatch(/pending/) })
    expect(width(root, '--sidebar-w')).toBe('0px')
    view.rerender(
      <LayoutProvider api={fake.api}>
        <AppFrame sidebarOpen panelShown onSidebarDocked={() => undefined} onCloseSidebar={noop} onClosePanel={noop}><main /></AppFrame>
      </LayoutProvider>,
    )
    expect(width(root, '--sidebar-w')).toBe('300px')
  })

  it('follows a sidebar drag and saves the size on release', async () => {
    const fake = recordingLayout()
    const { root } = frame(fake)
    const handle = handleOf('sidebar')
    drag(handle, 'clientX', 300, 340)
    expect(width(root, '--sidebar-w')).toBe('320px')
    expect(fake.writes).toEqual([])
    release(handle, 'clientX', 340)
    expect(width(root, '--sidebar-w')).toBe('320px')
    await writesAfterSettle(fake, [{ id: 'sidebar', size: 320 }])
  })

  it('grows the panel when the pointer moves left', async () => {
    const fake = recordingLayout()
    const { root } = frame(fake)
    const handle = handleOf('panel')
    drag(handle, 'clientX', 900, 850)
    expect(width(root, '--panel-w')).toBe('430px')
    release(handle, 'clientX', 850)
    await writesAfterSettle(fake, [{ id: 'panel', size: 430 }])
  })

  it('goes back to the default on a double click and saves the reset', async () => {
    const fake = recordingLayout({ sidebar: 400 })
    const { root } = frame(fake)
    await waitFor(() => { expect(width(root, '--sidebar-w')).toBe('400px') })
    fireEvent.doubleClick(handleOf('sidebar'))
    expect(width(root, '--sidebar-w')).toBe('280px')
    await writesAfterSettle(fake, [{ id: 'sidebar', size: null }])
  })

  it('resets the panel to its default on a double click and saves the reset', async () => {
    const fake = recordingLayout({ panel: 600 })
    const { root } = frame(fake)
    await waitFor(() => { expect(width(root, '--panel-w')).toBe('600px') })
    fireEvent.doubleClick(handleOf('panel'))
    expect(width(root, '--panel-w')).toBe('380px')
    await writesAfterSettle(fake, [{ id: 'panel', size: null }])
  })

  it('forgets the width it was dragged to when it closes, and opens again at the saved width', async () => {
    const fake = recordingLayout({ sidebar: 300, panel: 400 })
    const { view, root } = frame(fake)
    await waitFor(() => { expect(width(root, '--sidebar-w')).toBe('300px') })
    drag(handleOf('sidebar'), 'clientX', 300, 360)
    expect(width(root, '--sidebar-w')).toBe('360px')
    fireEvent.pointerMove(handleOf('sidebar'), { pointerId: 1, clientX: 0 })
    drag(handleOf('panel'), 'clientX', 900, 860)
    expect(width(root, '--panel-w')).toBe('440px')
    fireEvent.pointerMove(handleOf('panel'), { pointerId: 1, clientX: 1100 })
    view.rerender(
      <LayoutProvider api={fake.api}>
        <AppFrame sidebarOpen={false} panelShown={false} onSidebarDocked={() => undefined} onCloseSidebar={noop} onClosePanel={noop}><main /></AppFrame>
      </LayoutProvider>,
    )
    view.rerender(
      <LayoutProvider api={fake.api}>
        <AppFrame sidebarOpen panelShown onSidebarDocked={() => undefined} onCloseSidebar={noop} onClosePanel={noop}><main /></AppFrame>
      </LayoutProvider>,
    )
    expect(width(root, '--sidebar-w')).toBe('300px')
    expect(width(root, '--panel-w')).toBe('400px')
    expect(fake.writes).toEqual([])
  })

  it('closes the pane when dragged far below its minimum, without saving that size', async () => {
    const fake = recordingLayout({ panel: 400 })
    const closePanel = vi.fn()
    const { root } = frame(fake, { closePanel })
    await waitFor(() => { expect(width(root, '--panel-w')).toBe('400px') })
    drag(handleOf('panel'), 'clientX', 900, 1100)
    expect(closePanel).toHaveBeenCalledTimes(1)
    expect(width(root, '--panel-w')).toBe('400px')
    expect(fake.writes).toEqual([])
  })

  it('moves with the arrow keys', async () => {
    const fake = recordingLayout()
    const { root } = frame(fake)
    fireEvent.keyDown(handleOf('sidebar'), { key: 'ArrowRight' })
    expect(width(root, '--sidebar-w')).toBe('288px')
    await writesAfterSettle(fake, [{ id: 'sidebar', size: 288 }])
  })

  it('shrinks the panel first, then the sidebar, to keep the main column, and bounds each handle by the other pane', () => {
    const fake = recordingLayout()
    const { root } = frame(fake)
    act(() => { boxes.set(root, { width: 1000, height: 700 }) })
    expect(width(root, '--sidebar-w')).toBe('280px')
    expect(width(root, '--panel-w')).toBe('360px')
    expect(handleOf('sidebar').getAttribute('aria-valuemax')).toBe('360')
    expect(handleOf('panel').getAttribute('aria-valuemax')).toBe('440')
  })

  it('lets the panel grow past 800 px until the main column is down to its minimum', async () => {
    const fake = recordingLayout()
    const { root } = frame(fake)
    act(() => { boxes.set(root, { width: 2400, height: 700 }) })
    expect(handleOf('panel').getAttribute('aria-valuemax')).toBe('1840')
    drag(handleOf('panel'), 'clientX', 2000, 1000)
    expect(width(root, '--panel-w')).toBe('1380px')
    fireEvent.pointerMove(handleOf('panel'), { pointerId: 1, clientX: 0 })
    expect(width(root, '--panel-w')).toBe('1840px')
    release(handleOf('panel'), 'clientX', 0)
    await writesAfterSettle(fake, [{ id: 'panel', size: 1840 }, { id: 'sidebar', size: 200 }])
  })

  describe('squeezing the neighbor like a split view', () => {
    async function at1440() {
      const fake = recordingLayout()
      const { root } = frame(fake)
      await loaded()
      act(() => { boxes.set(root, { width: 1440, height: 700 }) })
      return { fake, root }
    }

    it('shrinks the main column to its minimum, then the sidebar to its minimum, while the panel handle is dragged left', async () => {
      const { fake, root } = await at1440()
      expect(handleOf('panel').getAttribute('aria-valuemax')).toBe('880')
      drag(handleOf('panel'), 'clientX', 1000, 0)
      expect(width(root, '--panel-w')).toBe('880px')
      expect(width(root, '--sidebar-w')).toBe('200px')
      expect(fake.writes).toEqual([])
      release(handleOf('panel'), 'clientX', 0)
      await writesAfterSettle(fake, [{ id: 'panel', size: 880 }, { id: 'sidebar', size: 200 }])
    })

    it('gives the sidebar its width back when the panel handle is dragged back right', async () => {
      const { fake, root } = await at1440()
      drag(handleOf('panel'), 'clientX', 1000, 0)
      fireEvent.pointerMove(handleOf('panel'), { pointerId: 1, clientX: 1100 })
      expect(width(root, '--sidebar-w')).toBe('280px')
      expect(width(root, '--panel-w')).toBe('280px')
      release(handleOf('panel'), 'clientX', 1100)
      await writesAfterSettle(fake, [{ id: 'panel', size: 280 }])
    })

    it('squeezes the panel to its minimum while the sidebar handle is dragged right', async () => {
      const { root } = await at1440()
      expect(handleOf('sidebar').getAttribute('aria-valuemax')).toBe('480')
      drag(handleOf('sidebar'), 'clientX', 300, 900)
      expect(width(root, '--sidebar-w')).toBe('480px')
      expect(width(root, '--panel-w')).toBe('380px')
    })

    it('squeezes the panel when the sidebar grows past the room', async () => {
      const fake = recordingLayout({ sidebar: 280, panel: 700 })
      const { root } = frame(fake)
      await waitFor(() => { expect(width(root, '--panel-w')).toBe('700px') })
      act(() => { boxes.set(root, { width: 1100, height: 700 }) })
      expect(width(root, '--panel-w')).toBe('460px')
      drag(handleOf('sidebar'), 'clientX', 300, 440)
      expect(width(root, '--sidebar-w')).toBe('420px')
      expect(width(root, '--panel-w')).toBe('320px')
      release(handleOf('sidebar'), 'clientX', 440)
      await writesAfterSettle(fake, [{ id: 'sidebar', size: 420 }, { id: 'panel', size: 320 }])
    })

    it('uses the same rule for the End key', async () => {
      const { fake, root } = await at1440()
      fireEvent.keyDown(handleOf('panel'), { key: 'End' })
      expect(width(root, '--panel-w')).toBe('880px')
      expect(width(root, '--sidebar-w')).toBe('200px')
      await writesAfterSettle(fake, [{ id: 'panel', size: 880 }, { id: 'sidebar', size: 200 }])
    })
  })

  it('floats the panel over the main column when the sidebar and the main column leave it less than its minimum', () => {
    const fake = recordingLayout()
    const { root } = frame(fake)
    act(() => { boxes.set(root, { width: 1000, height: 700 }) })
    expect(root.hasAttribute('data-panel-overlay')).toBe(false)
    act(() => { boxes.set(root, { width: 700, height: 700 }) })
    expect(root.hasAttribute('data-panel-overlay')).toBe(true)
    expect(root.hasAttribute('data-sidebar-overlay')).toBe(false)
    expect(width(root, '--panel-col')).toBe('0px')
    expect(width(root, '--panel-w')).toBe('380px')
    expect(width(root, '--sidebar-col')).toBe('280px')
    expect(handleOf('panel').getAttribute('aria-valuemax')).toBe('420')
    act(() => { boxes.set(root, { width: 1000, height: 700 }) })
    expect(root.hasAttribute('data-panel-overlay')).toBe(false)
    expect(width(root, '--panel-col')).toBe('360px')
  })

  it('floats the sidebar too when even its minimum does not fit beside the main column', () => {
    const fake = recordingLayout()
    const { root } = frame(fake)
    act(() => { boxes.set(root, { width: 500, height: 700 }) })
    expect(root.hasAttribute('data-sidebar-overlay')).toBe(true)
    expect(root.hasAttribute('data-panel-overlay')).toBe(true)
    expect(width(root, '--sidebar-col')).toBe('0px')
    expect(width(root, '--panel-col')).toBe('0px')
    expect(width(root, '--sidebar-w')).toBe('200px')
    expect(width(root, '--panel-w')).toBe('300px')
    expect(handleOf('sidebar').getAttribute('aria-valuemax')).toBe('220')
    expect(handleOf('panel').getAttribute('aria-valuemax')).toBe('300')
  })

  it('announces the width a pane really has, not the width it would like', () => {
    const fake = recordingLayout()
    const { root } = frame(fake, { panelShown: false })
    act(() => { boxes.set(root, { width: 150, height: 700 }) })
    expect(width(root, '--sidebar-w')).toBe('150px')
    expect(handleOf('sidebar').getAttribute('aria-valuenow')).toBe('150')
  })

  it('subtracts the rail from the room the panes share', () => {
    const fake = recordingLayout()
    const { root } = frame(fake)
    root.style.setProperty('--rail-w', '60px')
    act(() => { boxes.set(root, { width: 1000, height: 700 }) })
    expect(width(root, '--sidebar-w')).toBe('280px')
    expect(width(root, '--panel-w')).toBe('300px')
  })

  it('keeps the saved width of a floating pane, and its handle still resizes it', async () => {
    const fake = recordingLayout({ panel: 300 })
    const { root } = frame(fake)
    act(() => { boxes.set(root, { width: 700, height: 700 }) })
    await waitFor(() => { expect(width(root, '--panel-w')).toBe('300px') })
    expect(root.hasAttribute('data-panel-overlay')).toBe(true)
    drag(handleOf('panel'), 'clientX', 300, 260)
    expect(width(root, '--panel-w')).toBe('340px')
    release(handleOf('panel'), 'clientX', 260)
    await writesAfterSettle(fake, [{ id: 'panel', size: 340 }])
  })
})

describe('the sidebar through the app', () => {
  async function shown(api: Api) {
    const view = render(<App api={api} />)
    await screen.findAllByTestId('session-row')
    return { view, root: handleOf('sidebar').parentElement as HTMLElement }
  }

  it('keeps a dragged width after the app is mounted again on the same data', async () => {
    const api = createMockApi()
    const first = await shown(api)
    drag(handleOf('sidebar'), 'clientX', 300, 360)
    release(handleOf('sidebar'), 'clientX', 360)
    expect(first.root.style.getPropertyValue('--sidebar-w')).toBe('340px')
    await act(async () => { await Promise.resolve() })
    first.view.unmount()

    const second = await shown(api)
    await waitFor(() => { expect(second.root.style.getPropertyValue('--sidebar-w')).toBe('340px') })
    expect(second.root.className).not.toMatch(/pending/)
  })

  it('closes the sidebar from a drag and opens it again at the saved width', async () => {
    const api = createMockApi()
    await api.layout.set('sidebar', 360)
    const { root } = await shown(api)
    await waitFor(() => { expect(root.style.getPropertyValue('--sidebar-w')).toBe('360px') })
    drag(handleOf('sidebar'), 'clientX', 400, 100)
    expect(root.style.getPropertyValue('--sidebar-w')).toBe('0px')
    expect(has('sidebar')).toBe(false)
    fireEvent.click(screen.getByLabelText('Show sidebar'))
    expect(root.style.getPropertyValue('--sidebar-w')).toBe('360px')
    expect(has('sidebar')).toBe(true)
  })

  it('keeps the Hide sidebar and Hide side panel buttons working with the handles', async () => {
    const { root } = await shown(createMockApi())
    fireEvent.click(screen.getByLabelText('Hide sidebar'))
    expect(root.style.getPropertyValue('--sidebar-w')).toBe('0px')
    fireEvent.click(screen.getByLabelText('Hide side panel'))
    expect(root.style.getPropertyValue('--panel-w')).toBe('0px')
    expect(has('panel')).toBe(false)
  })
})

describe('the Active list handle', () => {
  function active(fake: ReturnType<typeof recordingLayout>) {
    const view = render(
      <LayoutProvider api={fake.api}>
        <ActiveList sessions={[]} selectedId={null} now={0} onSelect={() => undefined} />
      </LayoutProvider>,
    )
    return { view, section: screen.getByTestId('active-list'), handle: handleOf('active') }
  }

  it('is a horizontal separator named for the list, sized to its content until dragged', () => {
    const { section, handle } = active(recordingLayout())
    expect(screen.getByRole('separator', { name: 'Resize Active list' })).toBe(handle)
    expect(handle.getAttribute('aria-orientation')).toBe('horizontal')
    expect(section.style.height).toBe('')
  })

  it('grows when dragged up, from the section as it is now, and saves on release', async () => {
    const fake = recordingLayout()
    const { section, handle } = active(fake)
    act(() => { boxes.set(section, { width: 280, height: 140 }) })
    drag(handle, 'clientY', 500, 460)
    expect(section.style.height).toBe('180px')
    expect(section.style.maxHeight).toBe('none')
    release(handle, 'clientY', 460)
    await writesAfterSettle(fake, [{ id: 'active', size: 180 }])
  })

  it('is bounded by the sidebar height minus 180 and reset by a double click', async () => {
    const fake = recordingLayout({ active: 250 })
    const { section, handle } = active(fake)
    await waitFor(() => { expect(section.style.height).toBe('250px') })
    act(() => { boxes.set(section.parentElement as HTMLElement, { width: 280, height: 400 }) })
    expect(handle.getAttribute('aria-valuemax')).toBe('220')
    expect(section.style.height).toBe('220px')
    fireEvent.doubleClick(handle)
    expect(section.style.height).toBe('')
    await writesAfterSettle(fake, [{ id: 'active', size: null }])
  })
})

describe('the terminal handle', () => {
  function dock(fake: ReturnType<typeof recordingLayout>, onHide: () => void = () => undefined) {
    const api = { ...createMockApi(), ...fake.api }
    const view = render(
      <ApiProvider api={api}>
        <LayoutProvider api={fake.api}>
          <main>
            <TerminalPanel sessionId="s-jitter" onHide={onHide} />
          </main>
        </LayoutProvider>
      </ApiProvider>,
    )
    return { view, panel: screen.getByTestId('terminal-panel'), handle: handleOf('terminal') }
  }

  it('is named Resize terminal and starts with the dock at 300', () => {
    const { panel, handle } = dock(recordingLayout())
    expect(screen.getByRole('separator', { name: 'Resize terminal' })).toBe(handle)
    expect(panel.style.height).toBe('300px')
  })

  it('grows the dock when dragged up and saves on release', async () => {
    const fake = recordingLayout()
    const { panel, handle } = dock(fake)
    act(() => { boxes.set(panel, { width: 900, height: 300 }) })
    drag(handle, 'clientY', 500, 440)
    expect(panel.style.height).toBe('360px')
    release(handle, 'clientY', 440)
    await writesAfterSettle(fake, [{ id: 'terminal', size: 360 }])
  })

  it('stops at 70 percent of the main column', async () => {
    const { panel, handle } = dock(recordingLayout({ terminal: 800 }))
    await waitFor(() => { expect(panel.style.height).toBe('800px') })
    act(() => { boxes.set(panel.parentElement as HTMLElement, { width: 900, height: 600 }) })
    expect(handle.getAttribute('aria-valuemax')).toBe('420')
    expect(panel.style.height).toBe('420px')
  })

  it('forgets the height it was dragged to when it hides', () => {
    const onHide = vi.fn()
    const { panel, handle } = dock(recordingLayout(), onHide)
    act(() => { boxes.set(panel, { width: 900, height: 300 }) })
    drag(handle, 'clientY', 500, 460)
    expect(panel.style.height).toBe('340px')
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 900 })
    expect(onHide).toHaveBeenCalledTimes(1)
    expect(panel.style.height).toBe('300px')
  })

  it('resets on a double click and hides the dock when dragged far down', async () => {
    const fake = recordingLayout({ terminal: 500 })
    const onHide = vi.fn()
    const { panel, handle } = dock(fake, onHide)
    await waitFor(() => { expect(panel.style.height).toBe('500px') })
    fireEvent.doubleClick(handle)
    expect(panel.style.height).toBe('300px')
    await writesAfterSettle(fake, [{ id: 'terminal', size: null }])
    drag(handle, 'clientY', 100, 600)
    expect(onHide).toHaveBeenCalledTimes(1)
    expect(fake.writes).toHaveLength(1)
  })
})

describe('the source preview handle', () => {
  function peek(fake: ReturnType<typeof recordingLayout>) {
    const base = createMockApi()
    const api: Api = { ...base, ...fake.api, writing: { ...base.writing, source: () => Promise.resolve({ path: 'a.tex', line: 2, first: 1, lines: ['one', 'two', 'three'] }) } }
    const view = render(
      <ApiProvider api={api}>
        <LayoutProvider api={fake.api}>
          <div>
            <SourcePeek sessionId="s1" target={{ path: 'a.tex', line: 2 }} onClose={() => undefined} />
          </div>
        </LayoutProvider>
      </ApiProvider>,
    )
    return { view, block: screen.getByTestId('source-peek'), handle: handleOf('peek') }
  }

  it('is named Resize source preview and leaves the block at its content height until dragged', () => {
    const { block, handle } = peek(recordingLayout())
    expect(screen.getByRole('separator', { name: 'Resize source preview' })).toBe(handle)
    expect(block.style.height).toBe('')
    expect(block.hasAttribute('data-sized')).toBe(false)
  })

  it('grows when dragged up, is capped at 60 percent of the panel, and resets on a double click', async () => {
    const fake = recordingLayout()
    const { block, handle } = peek(fake)
    act(() => {
      boxes.set(block.parentElement as HTMLElement, { width: 380, height: 500 })
      boxes.set(block, { width: 380, height: 120 })
    })
    drag(handle, 'clientY', 500, 450)
    expect(block.style.height).toBe('170px')
    expect(block.hasAttribute('data-sized')).toBe(true)
    release(handle, 'clientY', 450)
    await writesAfterSettle(fake, [{ id: 'peek', size: 170 }])
    expect(handle.getAttribute('aria-valuemax')).toBe('300')
    drag(handle, 'clientY', 500, 100)
    expect(block.style.height).toBe('300px')
    fireEvent.doubleClick(handle)
    expect(block.style.height).toBe('')
  })
})

describe('the settings navigation handle', () => {
  function settings(fake: ReturnType<typeof recordingLayout>) {
    const api = { ...createMockApi(), ...fake.api }
    const view = render(
      <ApiProvider api={api}>
        <LayoutProvider api={fake.api}>
          <SettingsDialog entries={[]} route={{ page: null, skill: null }} onClose={() => undefined} />
        </LayoutProvider>
      </ApiProvider>,
    )
    return { view, dialog: screen.getByTestId('settings'), handle: handleOf('settingsNav') }
  }

  it('is a labelled separator on the nav edge, with the nav at 188 by default', () => {
    const { dialog, handle } = settings(recordingLayout())
    expect(screen.getByRole('separator', { name: 'Resize settings navigation' })).toBe(handle)
    expect(dialog.style.getPropertyValue('--settings-nav-w')).toBe('188px')
    expect(within(dialog).getByRole('button', { name: 'Close' })).toBeTruthy()
  })

  it('follows a drag, saves on release and resets on a double click', async () => {
    const fake = recordingLayout()
    const { dialog, handle } = settings(fake)
    await loaded()
    drag(handle, 'clientX', 188, 240)
    expect(dialog.style.getPropertyValue('--settings-nav-w')).toBe('240px')
    release(handle, 'clientX', 240)
    await writesAfterSettle(fake, [{ id: 'settingsNav', size: 240 }])
    expect(dialog.style.getPropertyValue('--settings-nav-w')).toBe('240px')
    fireEvent.doubleClick(handle)
    expect(dialog.style.getPropertyValue('--settings-nav-w')).toBe('188px')
    await writesAfterSettle(fake, [{ id: 'settingsNav', size: 240 }, { id: 'settingsNav', size: null }])
  })

  it('leaves the page at least 320 wide, so a saved width cannot squeeze it out of a narrow window', async () => {
    const { dialog, handle } = settings(recordingLayout({ settingsNav: 320 }))
    await waitFor(() => { expect(dialog.style.getPropertyValue('--settings-nav-w')).toBe('320px') })
    act(() => { boxes.set(dialog, { width: 560, height: 600 }) })
    expect(handle.getAttribute('aria-valuemax')).toBe('240')
    expect(handle.getAttribute('aria-valuenow')).toBe('240')
    expect(dialog.style.getPropertyValue('--settings-nav-w')).toBe('240px')
    act(() => { boxes.set(dialog, { width: 312, height: 600 }) })
    expect(dialog.style.getPropertyValue('--settings-nav-w')).toBe('140px')
  })
})

describe('the paper runs pane', () => {
  const run = { 'GET /api/paper/runs': { runs: [] } }
  function runsPage(fake: ReturnType<typeof recordingLayout>) {
    const request = vi.fn<Api['request']>((path, method) => {
      const found = (run as Record<string, unknown>)[`${method} ${path}`]
      return found === undefined ? Promise.reject(new Error(`no route ${method} ${path}`)) : Promise.resolve(found)
    })
    const host = clientHost({ ...createMockApi(), request })
    const RunsPage = client.views['runs'] as () => ReactNode
    const view = render(
      <LayoutProvider api={fake.api}>
        <ClientHostContext value={host}>
          <RunsPage />
        </ClientHostContext>
      </LayoutProvider>,
    )
    return { view, pane: screen.getByRole('navigation', { name: 'Paper runs' }).parentElement as HTMLElement, handle: handleOf('paperRuns') }
  }

  it('wraps the runs list in a pane of 240 with a handle named Resize runs list', () => {
    const { pane, handle } = runsPage(recordingLayout())
    expect(screen.getByRole('separator', { name: 'Resize runs list' })).toBe(handle)
    expect(pane.style.getPropertyValue('--pane-w')).toBe('240px')
    expect(pane.contains(handle)).toBe(true)
    expect(pane.className).toMatch(/list/)
    expect(handle.getAttribute('aria-valuemin')).toBe('160')
    expect(handle.getAttribute('aria-valuemax')).toBe('480')
  })

  it('widens with the pointer, saves, and resets on a double click', async () => {
    const fake = recordingLayout()
    const { pane, handle } = runsPage(fake)
    await loaded()
    drag(handle, 'clientX', 240, 300)
    expect(pane.style.getPropertyValue('--pane-w')).toBe('300px')
    release(handle, 'clientX', 300)
    await writesAfterSettle(fake, [{ id: 'paperRuns', size: 300 }])
    expect(pane.style.getPropertyValue('--pane-w')).toBe('300px')
    fireEvent.doubleClick(handle)
    expect(pane.style.getPropertyValue('--pane-w')).toBe('240px')
    await writesAfterSettle(fake, [{ id: 'paperRuns', size: 300 }, { id: 'paperRuns', size: null }])
  })

  it('loads its saved width', async () => {
    const { pane } = runsPage(recordingLayout({ paperRuns: 400 } satisfies LayoutSizes))
    await waitFor(() => { expect(pane.style.getPropertyValue('--pane-w')).toBe('400px') })
  })
})

describe('the frame stylesheet, which jsdom cannot lay out', () => {
  const app = (selector: string) => cssRule('App.module.css', selector)

  it('takes the sidebar and panel columns from the sizes, with the old widths as the fallback', () => {
    const columns = app('.app')['grid-template-columns']
    expect(columns).toContain('var(--sidebar-col, 280px)')
    expect(columns).toContain('var(--panel-col, 380px)')
  })

  it('takes the settings navigation column from the saved width', () => {
    expect(cssRule('settings/Settings.module.css', '.dialog')['grid-template-columns']).toBe('var(--settings-nav-w, 188px) minmax(0, 1fr)')
  })

  it('keeps the frame invisible until the saved sizes load', () => {
    expect(app('.pending')['visibility']).toBe('hidden')
  })

  it('puts each handle on the edge it resizes', () => {
    expect(app('.sidebarHandle')['left']).toBe('calc(var(--rail-w) + var(--sidebar-w))')
    expect(app('.panelHandle')['left']).toBe('calc(100% - var(--panel-w))')
  })

  it('keeps each pane in its own grid column', () => {
    expect(app('.app > aside[aria-label="Sessions"]')['grid-column']).toBe('2')
    expect(app('.app > [data-testid="side-panel"]')['grid-column']).toBe('4')
  })

  it('floats a pane that does not fit over the main column at its own width', () => {
    const sidebar = app('.app[data-sidebar-overlay] > aside[aria-label="Sessions"]')
    expect(sidebar['position']).toBe('absolute')
    expect(sidebar['width']).toBe('var(--sidebar-w)')
    const panel = app('.app[data-panel-overlay] > [data-testid="side-panel"]')
    expect(panel['position']).toBe('absolute')
    expect(panel['width']).toBe('var(--panel-w)')
    expect(panel['right']).toBe('0')
    expect(sidebar['left']).toBe('0')
  })

  it('stacks the floating sidebar over the floating panel', () => {
    const sidebar = Number(app('.app[data-sidebar-overlay] > aside[aria-label="Sessions"]')['z-index'])
    const panel = Number(app('.app[data-panel-overlay] > [data-testid="side-panel"]')['z-index'])
    expect(sidebar).toBeGreaterThan(panel)
  })

  it('positions the stacked panes and the settings navigation handle against their containers', () => {
    expect(cssRule('ActiveList.module.css', '.section')['position']).toBe('relative')
    expect(cssRule('TerminalPanel.module.css', '.dock')['position']).toBe('relative')
    expect(cssRule('PdfPanel.module.css', '.source')['position']).toBe('relative')
    expect(cssRule('Pane.module.css', '.pane')['position']).toBe('relative')
    expect(cssRule('Pane.module.css', '.edge')['left']).toBe('100%')
    expect(cssRule('settings/Settings.module.css', '.navHandle')['left']).toBe('var(--settings-nav-w)')
  })

  it('lets a dragged height beat the preview cap', () => {
    expect(cssRule('PdfPanel.module.css', '.source[data-sized] > .peek')['max-height']).toBe('none')
  })
})
