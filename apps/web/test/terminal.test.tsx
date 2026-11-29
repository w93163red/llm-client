import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TerminalInfo } from '@mishu/protocol'
import type { TerminalExit } from '@mishu/protocol'
import type { TerminalApi, TerminalConnection, TerminalHandlers } from '../src/api/terminal.ts'
import type { Api } from '../src/api/client.ts'
import { Rail } from '../src/components/Rail.tsx'
import { TerminalPanel } from '../src/components/TerminalPanel.tsx'
import { SCROLL_ROOT_PROPS } from '../src/lib/useNearViewport.ts'
import { ToolRow } from '../src/components/ToolRow.tsx'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import type { ConversationState, ToolBlock } from '../src/conversation/reducer.ts'
import { ApiProvider } from '../src/state/api-context.tsx'
import { eventStream, railProps } from './fixtures.ts'
import { newTargetsStartNear, observerOptionsFor, scrolledTo } from './intersection-observer.ts'

const fake = vi.hoisted(() => {
  interface Screen {
    writes: (string | Uint8Array)[]
    dataHandlers: ((text: string) => void)[]
    resizeHandlers: ((size: { cols: number; rows: number }) => void)[]
    disposed: boolean
    options: Record<string, unknown>
    cols: number
    rows: number
  }
  const screens: Screen[] = []
  class Terminal {
    readonly screen: Screen
    options: Record<string, unknown>
    cols = 100
    rows = 30
    constructor(options: Record<string, unknown>) {
      this.options = options
      this.screen = { writes: [], dataHandlers: [], resizeHandlers: [], disposed: false, options, cols: 100, rows: 30 }
      screens.push(this.screen)
    }
    loadAddon(): void {}
    open(): void {}
    focus(): void {}
    reset(): void {
      this.screen.writes.length = 0
    }
    write(chunk: string | Uint8Array): void {
      this.screen.writes.push(chunk)
    }
    onData(handler: (text: string) => void) {
      this.screen.dataHandlers.push(handler)
      return { dispose: () => undefined }
    }
    onBinary() {
      return { dispose: () => undefined }
    }
    onResize(handler: (size: { cols: number; rows: number }) => void) {
      this.screen.resizeHandlers.push(handler)
      return { dispose: () => undefined }
    }
    dispose(): void {
      this.screen.disposed = true
    }
  }
  class FitAddon {
    fit(): void {}
  }
  return { screens, Terminal, FitAddon }
})

vi.mock('@xterm/xterm', () => ({ Terminal: fake.Terminal }))
vi.mock('@xterm/addon-fit', () => ({ FitAddon: fake.FitAddon }))

const decoder = new TextDecoder()
const textOf = (writes: readonly (string | Uint8Array)[]) => writes.map((w) => (typeof w === 'string' ? w : decoder.decode(w))).join('')

beforeEach(() => {
  fake.screens.length = 0
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} })
})
afterEach(() => {
  vi.unstubAllGlobals()
})

function stateFrom(bodies: Record<string, unknown>[]): ConversationState {
  const next = eventStream()
  return bodies.reduce<ConversationState>((state, body) => conversationReducer(state, { type: 'event', event: next(body) }), initialConversation)
}

const lsEvents = [
  { kind: 'tool.start', toolCallId: 't1', title: 'Run ls', toolKind: 'execute', rawInput: { command: 'ls --color' } },
  { kind: 'tool.update', toolCallId: 't1', status: 'in_progress', content: [], terminal: { id: 't1', data: '\u001b[32mgreen\u001b[0m MARK\r\n' } },
  { kind: 'tool.update', toolCallId: 't1', status: 'in_progress', content: [], terminal: { id: 't1', data: 'second line\r\n' } },
  { kind: 'tool.update', toolCallId: 't1', status: 'completed', content: [], terminal: { id: 't1', exit: { code: 0, signal: null } } },
]

function toolOf(state: ConversationState): ToolBlock {
  const tool = state.blocks.find((b): b is ToolBlock => b.type === 'tool')
  if (!tool) throw new Error('no tool block')
  return tool
}

describe('display terminal in a tool call', () => {
  it('accumulates the terminal chunks and the exit status in the tool block', () => {
    expect(toolOf(stateFrom(lsEvents)).terminal).toEqual({ data: '\u001b[32mgreen\u001b[0m MARK\r\nsecond line\r\n', exit: { code: 0, signal: null } })
  })

  it('draws the output with its colours in a read-only terminal inside the tool card, and shows the exit code', async () => {
    render(<ToolRow tool={toolOf(stateFrom(lsEvents))} waitingForApproval={false} now={0} onOpenShells={() => undefined} />)

    expect(screen.queryByTestId('tool-terminal')).toBeNull()
    fireEvent.click(screen.getByRole('button', { expanded: false }))
    expect(await screen.findByTestId('tool-terminal')).toBeTruthy()
    await waitFor(() => { expect(fake.screens).toHaveLength(1) })
    const [screenOfCard] = fake.screens
    expect(textOf(screenOfCard?.writes ?? [])).toContain('\u001b[32mgreen\u001b[0m MARK\r\nsecond line\r\n')
    expect(screenOfCard?.options).toMatchObject({ disableStdin: true })
    expect(screen.getByText('exit 0')).toBeTruthy()
  })

  it('opens no screen for a terminal far from the viewport, draws all its output once it comes near, and closes the screen when it leaves', async () => {
    newTargetsStartNear(false)
    render(
      <div data-testid="scroller" {...SCROLL_ROOT_PROPS}>
        <ToolRow tool={toolOf(stateFrom(lsEvents))} waitingForApproval={false} now={0} onOpenShells={() => undefined} />
      </div>,
    )
    fireEvent.click(screen.getByRole('button', { expanded: false }))
    const host = await screen.findByTestId('tool-terminal')
    expect(observerOptionsFor(host)?.root).toBe(screen.getByTestId('scroller'))
    expect(host.getAttribute('style')).toContain('height')
    expect(fake.screens).toHaveLength(0)

    act(() => { scrolledTo(host, true) })
    expect(fake.screens).toHaveLength(1)
    expect(textOf(fake.screens[0]?.writes ?? [])).toContain('\u001b[32mgreen\u001b[0m MARK\r\nsecond line\r\n')

    act(() => { scrolledTo(host, false) })
    expect(fake.screens[0]?.disposed).toBe(true)

    act(() => { scrolledTo(host, true) })
    expect(fake.screens).toHaveLength(2)
    expect(textOf(fake.screens[1]?.writes ?? [])).toContain('second line')
  })

  it('preserves each terminal disclosure when a command fails during streaming', () => {
    const cards = (failed: boolean) => ['build', 'test'].map((id) => {
      const tool = toolOf(stateFrom([
        { kind: 'tool.start', toolCallId: id, title: id, toolKind: 'execute' },
        { kind: 'tool.update', toolCallId: id, status: 'in_progress', content: [], terminal: { id, data: 'running' } },
        ...(failed && id === 'test' ? [{ kind: 'tool.update', toolCallId: id, status: 'failed', content: [], terminal: { id, exit: { code: 1, signal: null } } }] : []),
      ]))
      return <ToolRow key={id} tool={tool} waitingForApproval={false} now={0} onOpenShells={() => undefined} />
    })
    const { rerender } = render(<>{cards(false)}</>)
    fireEvent.click(screen.getByRole('button', { name: 'build', expanded: false }))
    rerender(<>{cards(true)}</>)

    expect(screen.getByRole('button', { name: 'build', expanded: true })).toBeTruthy()
    expect(screen.getByRole('button', { name: /test.*exit 1/, expanded: false })).toBeTruthy()
  })

  it('keeps a tool call without a terminal as plain output text', () => {
    const state = stateFrom([
      { kind: 'tool.start', toolCallId: 't2', title: 'Run', toolKind: 'execute', rawInput: { command: 'echo' } },
      { kind: 'tool.end', toolCallId: 't2', ok: true, output: 'line one\nline two', fullOutputLength: 17, durationMs: 4 },
    ])
    render(<ToolRow tool={toolOf(state)} waitingForApproval={false} now={0} onOpenShells={() => undefined} />)
    fireEvent.click(screen.getByRole('button', { expanded: false }))

    expect(screen.queryByTestId('tool-terminal')).toBeNull()
    expect(screen.getByText(/line one/)).toBeTruthy()
  })
})

describe('Rail terminal button', () => {
  it('toggles the panel and shows as current while it is open', () => {
    const toggles: number[] = []
    const props = railProps({ onToggleTerminal: () => toggles.push(1) })
    const { rerender } = render(<Rail {...props} />)

    fireEvent.click(screen.getByTestId('rail-terminal'))
    expect(toggles).toEqual([1])
    expect(screen.getByTestId('rail-terminal').getAttribute('aria-current')).toBeNull()
    rerender(<Rail {...props} terminalOpen />)
    expect(screen.getByTestId('rail-terminal').getAttribute('aria-current')).toBe('page')
  })
})

interface FakeLink {
  readonly handlers: TerminalHandlers
  readonly cursor: number | undefined
  readonly input: Uint8Array[]
  readonly resizes: [number, number][]
  closed: boolean
}

function info(id: string, over: Partial<TerminalInfo> = {}): TerminalInfo {
  return TerminalInfo.parse({
    id,
    sessionId: 's1',
    cwd: '/work',
    shell: '/bin/zsh',
    cols: 80,
    rows: 24,
    pid: 4242,
    startedAt: '2026-11-10T12:00:00.000Z',
    cursor: 0,
    ...over,
  })
}

function fakeApi(initial: TerminalInfo[]) {
  const links: FakeLink[] = []
  const created: string[] = []
  const closedIds: string[] = []
  let listed = initial
  const terminals: TerminalApi = {
    list: () => Promise.resolve(listed),
    create: () => {
      const next = info(`t-${String(created.length + 1)}`)
      created.push(next.id)
      listed = [...listed, next]
      return Promise.resolve(next)
    },
    close: (id) => {
      closedIds.push(id)
      return Promise.resolve()
    },
    connect: (_id, cursor, handlers) => {
      const link: FakeLink = { handlers, cursor, input: [], resizes: [], closed: false }
      links.push(link)
      const connection: TerminalConnection = {
        input: (bytes) => link.input.push(bytes),
        resize: (cols, rows) => link.resizes.push([cols, rows]),
        close: () => { link.closed = true },
      }
      return Promise.resolve(connection)
    },
  }
  return { api: { terminals } as unknown as Api, links, created, closedIds }
}

function panel(api: Api) {
  return render(
    <ApiProvider api={api}>
      <TerminalPanel sessionId="s1" onHide={() => undefined} />
    </ApiProvider>,
  )
}

const bytes = (text: string) => new TextEncoder().encode(text)

describe('TerminalPanel', () => {
  it('opens one shell when the session has none, shows its output and sends typed input and the fitted size', async () => {
    const { api, links, created } = fakeApi([])
    panel(api)

    await waitFor(() => { expect(links).toHaveLength(1) })
    expect(created).toEqual(['t-1'])
    const [link] = links
    const [term] = fake.screens
    await waitFor(() => { expect(link?.resizes).toEqual([[100, 30]]) })

    act(() => { link?.handlers.onOutput(bytes('hello MARK\r\n')) })
    act(() => { link?.handlers.onSynced(12) })
    expect(textOf(term?.writes ?? [])).toBe('hello MARK\r\n')

    act(() => { term?.dataHandlers[0]?.('ls\r') })
    expect(link?.input.map((b) => decoder.decode(b))).toEqual(['ls\r'])
    act(() => { term?.resizeHandlers[0]?.({ cols: 120, rows: 40 }) })
    expect(link?.resizes.at(-1)).toEqual([120, 40])
  })

  it('attaches to the terminals the server already has instead of creating one, so a reload sees them again', async () => {
    const { api, links, created } = fakeApi([info('keep-1'), info('keep-2')])
    panel(api)

    await waitFor(() => { expect(links).toHaveLength(1) })
    expect(created).toEqual([])
    expect(screen.getAllByTestId('terminal-tab').map((tab) => tab.textContent)).toEqual(['Terminal 1', 'Terminal 2'])
    expect(links[0]?.cursor).toBeUndefined()
  })

  it('reconnects from the cursor it reached when the socket drops, and not when the server closed the terminal', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const { api, links } = fakeApi([info('a')])
      panel(api)
      await waitFor(() => { expect(links).toHaveLength(1) })
      act(() => { links[0]?.handlers.onSynced(100) })
      act(() => { links[0]?.handlers.onOutput(bytes('twelve bytes')) })

      act(() => { links[0]?.handlers.onClosed('lost') })
      expect(screen.getByTestId('terminal-status').textContent).toBe('Connection lost, reconnecting')
      await act(async () => { await vi.advanceTimersByTimeAsync(600) })
      await waitFor(() => { expect(links).toHaveLength(2) })
      expect(links[1]?.cursor).toBe(112)

      act(() => { links[1]?.handlers.onClosed('terminal-closed') })
      await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
      expect(links).toHaveLength(2)
      expect(screen.getByTestId('terminal-status').textContent).toBe('Terminal closed')
    } finally {
      vi.useRealTimers()
    }
  })

  it('says how the process ended and marks the tab', async () => {
    const { api, links } = fakeApi([info('a')])
    panel(api)
    await waitFor(() => { expect(links).toHaveLength(1) })

    const exit: TerminalExit = { code: 3, signal: null }
    act(() => { links[0]?.handlers.onExit(exit) })

    expect(screen.getByTestId('terminal-status').textContent).toBe('Process exited with code 3')
  })

  it('closes a tab through the API, and opens a new terminal from the plus button', async () => {
    const { api, links, created, closedIds } = fakeApi([info('a')])
    panel(api)
    await waitFor(() => { expect(links).toHaveLength(1) })

    fireEvent.click(screen.getByTestId('terminal-new'))
    await waitFor(() => { expect(created).toEqual(['t-1']) })
    await waitFor(() => { expect(screen.getAllByTestId('terminal-tab')).toHaveLength(2) })

    fireEvent.click(screen.getAllByTestId('terminal-close')[0] as HTMLElement)
    await waitFor(() => { expect(closedIds).toEqual(['a']) })
    await waitFor(() => { expect(screen.getAllByTestId('terminal-tab')).toHaveLength(1) })
  })

  it('shows the reason when the server refuses a terminal', async () => {
    const { api } = fakeApi([])
    api.terminals.list = () => Promise.reject(new Error('terminals are off because this server listens beyond loopback'))
    panel(api)

    expect((await screen.findByTestId('terminal-error')).textContent).toContain('listens beyond loopback')
  })
})
