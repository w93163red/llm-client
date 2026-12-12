import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AgentInfo } from '@mishu/protocol'
import type { SelectOption, SessionView } from '@mishu/protocol'
import { createMockApi } from '../src/api/mock.ts'
import type { Api } from '../src/api/client.ts'
import { NO_ATTACHMENTS } from '../src/attachments/prompt.ts'
import { NewSession } from '../src/components/NewSession.tsx'
import { requestModelPicker } from '../src/lib/model-picker.ts'
import { newSessionDefaults } from '../src/sessions/newSession.ts'
import { summary, typeFolder } from './fixtures.ts'

const agent = (id: 'claude' | 'codex' | 'dsh' | 'fake', installed: boolean) =>
  AgentInfo.parse({ id, command: `${id}-acp`, args: [], envDropPatterns: [], strictMode: { via: 'session-mode', modeId: 'default' }, installed })

function stubApi(over: Partial<Api> = {}): Api {
  return {
    ...createMockApi(),
    listAgents: () => Promise.resolve([agent('claude', true), agent('codex', false)]),
    agentModel: () => Promise.resolve(null),
    ...over,
  }
}

async function openAgentList() {
  fireEvent.click(await screen.findByTestId('session-settings'))
  fireEvent.click(screen.getByTestId('agent-picker'))
}

describe('newSessionDefaults', () => {
  it('takes the agent and folder of the most recently updated session when that agent is installed', () => {
    const older = summary('a', 'A', 'idle', { agent: 'claude', updatedAgo: 500 })
    const newer = { ...summary('b', 'B', 'idle', { agent: 'codex', updatedAgo: 5 }), cwd: '/work/b' }
    expect(newSessionDefaults([older, newer], [agent('claude', true), agent('codex', true)])).toEqual({ agent: 'codex', cwd: '/work/b' })
    expect(newSessionDefaults([older, newer], [agent('claude', true), agent('codex', false)])).toEqual({ agent: 'claude', cwd: '/work/b' })
  })

  it('prefers the fake agent over a real one when it is listed and no session says otherwise', () => {
    expect(newSessionDefaults([], [agent('claude', true), agent('fake', true)]).agent).toBe('fake')
  })

  it('has no agent when none is installed and no folder when there are no sessions', () => {
    expect(newSessionDefaults([], [agent('codex', false)])).toEqual({ agent: null, cwd: '' })
  })
})

describe('NewSession', () => {
  it('creates the session in the typed folder with the picked agent, sends the first message, then reports the session', async () => {
    const created = { ...summary('s9', 'New session', 'idle'), cwd: '/work/app' } satisfies SessionView
    const createSession = vi.fn<Api['createSession']>(() => Promise.resolve(created))
    const prompt = vi.fn<Api['prompt']>(() => Promise.resolve())
    const onCreated = vi.fn()
    render(<NewSession api={stubApi({ createSession, prompt })} sessions={[]} onCreated={onCreated} onOpenSession={() => undefined} />)

    await screen.findByText('Claude Code')
    typeFolder('/work/app')
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'pong' } })
    fireEvent.click(screen.getByTestId('start-button'))

    await waitFor(() => { expect(onCreated).toHaveBeenCalledExactlyOnceWith(created) })
    expect(createSession).toHaveBeenCalledExactlyOnceWith({ agent: 'claude', cwd: '/work/app' })
    expect(prompt).toHaveBeenCalledExactlyOnceWith('s9', 'pong', NO_ATTACHMENTS)
  })

  it('asks the agent to use its strict mode when Ask before edits is on, and sends no mode otherwise', async () => {
    const createSession = vi.fn<Api['createSession']>(() => Promise.resolve(summary('s9', 'New session', 'idle')))
    const strictCodex = AgentInfo.parse({ id: 'codex', command: 'codex-acp', args: [], envDropPatterns: [], strictMode: { via: 'session-mode', modeId: 'read-only' }, installed: true })
    render(<NewSession api={stubApi({ createSession, listAgents: () => Promise.resolve([strictCodex]) })} sessions={[]} onCreated={() => undefined} onOpenSession={() => undefined} />)

    await screen.findByText('Codex')
    typeFolder('/work/app')
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'edit it' } })
    fireEvent.click(screen.getByTestId('session-settings'))
    const toggle = screen.getByRole('switch', { name: 'Ask before edits' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(screen.getByTestId('session-settings').textContent).toContain('Codex, Ask first')
    fireEvent.click(screen.getByTestId('start-button'))

    await waitFor(() => { expect(createSession).toHaveBeenCalledOnce() })
    expect(createSession).toHaveBeenCalledWith({ agent: 'codex', cwd: '/work/app', agentMode: 'read-only' })
  })

  it('shows only the four context window values and saves the selection for a new Codex session', async () => {
    const createSession = vi.fn<Api['createSession']>(() => Promise.resolve(summary('s9', 'New session', 'idle')))
    render(<NewSession api={stubApi({ createSession, listAgents: () => Promise.resolve([agent('codex', true)]) })} sessions={[]} onCreated={() => undefined} onOpenSession={() => undefined} />)

    await screen.findByText('Codex')
    typeFolder('/work/app')
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'use a larger window' } })
    fireEvent.click(screen.getByTestId('session-settings'))
    fireEvent.click(screen.getByTestId('context-window-picker'))
    const menu = screen.getByRole('listbox', { name: 'Context window' })
    expect(within(menu).getAllByRole('option').map((option) => option.textContent)).toEqual(['Default', '128,000', '500,000', '1,000,000'])
    expect(within(menu).getByRole('option', { name: 'Default' }).getAttribute('aria-selected')).toBe('true')
    fireEvent.click(within(menu).getByRole('option', { name: '1,000,000' }))
    expect(screen.getByTestId('context-window-current').textContent).toBe('1,000,000')
    fireEvent.click(screen.getByTestId('context-window-picker'))
    fireEvent.click(screen.getByRole('option', { name: '500,000' }))
    expect(screen.getByTestId('context-window-current').textContent).toBe('500,000')
    expect(screen.getByTestId('context-window-picker').getAttribute('title')).toBeNull()
    fireEvent.click(screen.getByTestId('start-button'))

    await waitFor(() => { expect(createSession).toHaveBeenCalledWith({ agent: 'codex', cwd: '/work/app', codexContextWindow: 500000 }) })
  })

  it('hides Ask before edits for an agent whose strict mode is not a session mode', async () => {
    const opencode = AgentInfo.parse({ id: 'fake', command: 'fake', args: [], envDropPatterns: [], strictMode: { via: 'agent-config' }, installed: true })
    render(<NewSession api={stubApi({ listAgents: () => Promise.resolve([opencode]) })} sessions={[]} onCreated={() => undefined} onOpenSession={() => undefined} />)

    fireEvent.click(await screen.findByTestId('session-settings'))
    expect(screen.getByTestId('agent-picker')).toBeTruthy()
    expect(screen.queryByTestId('context-window-picker')).toBeNull()
    expect(screen.queryByTestId('strict-toggle')).toBeNull()
  })

  it('lists an agent that is not installed as disabled with the reason, and does not select it', async () => {
    render(<NewSession api={stubApi()} sessions={[]} onCreated={() => undefined} onOpenSession={() => undefined} />)
    await openAgentList()

    const option = screen.getByTestId('agent-option-codex')
    expect(option.textContent).toContain('Not installed')
    expect(option.textContent).toContain('codex-acp is not installed on this machine')
    expect(option.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(option)
    expect(screen.getByTestId('session-settings').textContent).toContain('Claude Code')
  })

  it('goes back to the rows after an installed agent is picked, and the control names it', async () => {
    const createSession = vi.fn<Api['createSession']>(() => Promise.resolve(summary('s9', 'New session', 'idle')))
    const strictCodex = AgentInfo.parse({ id: 'codex', command: 'codex-acp', args: [], envDropPatterns: [], strictMode: { via: 'session-mode', modeId: 'read-only' }, installed: true })
    render(<NewSession api={stubApi({ createSession, listAgents: () => Promise.resolve([agent('claude', true), strictCodex]) })} sessions={[]} onCreated={() => undefined} onOpenSession={() => undefined} />)

    await openAgentList()
    fireEvent.click(screen.getByTestId('agent-option-codex'))

    expect(screen.queryByTestId('agent-option-codex')).toBeNull()
    expect(screen.getByTestId('agent-current').textContent).toBe('Codex')
    expect(screen.getByRole('switch', { name: 'Ask before edits' })).toBeTruthy()
    expect(screen.getByTestId('session-settings').textContent).toContain('Codex')
  })

  it('keeps the text and shows the server message when creating the session fails', async () => {
    const createSession = vi.fn<Api['createSession']>(() => Promise.reject(new Error('claude-acp is not installed')))
    const onCreated = vi.fn()
    render(<NewSession api={stubApi({ createSession })} sessions={[]} onCreated={onCreated} onOpenSession={() => undefined} />)

    await screen.findByText('Claude Code')
    typeFolder('/work/app')
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'pong' } })
    fireEvent.click(screen.getByTestId('start-button'))

    expect((await screen.findByRole('alert')).textContent).toBe('Could not start the session: claude-acp is not installed')
    expect(screen.getByLabelText<HTMLTextAreaElement>('Message').value).toBe('pong')
    expect(onCreated).not.toHaveBeenCalled()
  })

  it('does not create the session twice when only the first message failed', async () => {
    const created = summary('s9', 'New session', 'idle')
    const createSession = vi.fn<Api['createSession']>(() => Promise.resolve(created))
    const prompt = vi.fn<Api['prompt']>().mockRejectedValueOnce(new Error('busy')).mockResolvedValue(undefined)
    const onCreated = vi.fn()
    render(<NewSession api={stubApi({ createSession, prompt })} sessions={[]} onCreated={onCreated} onOpenSession={() => undefined} />)

    await screen.findByText('Claude Code')
    typeFolder('/work/app')
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'pong' } })
    fireEvent.click(screen.getByTestId('start-button'))
    await screen.findByRole('alert')
    fireEvent.click(screen.getByTestId('start-button'))

    await waitFor(() => { expect(onCreated).toHaveBeenCalledOnce() })
    expect(createSession).toHaveBeenCalledOnce()
    expect(prompt).toHaveBeenCalledTimes(2)
  })

  it('blocks sending until the folder is an absolute path and the message is not empty', async () => {
    render(<NewSession api={stubApi()} sessions={[]} onCreated={() => undefined} onOpenSession={() => undefined} />)
    await screen.findByText('Claude Code')
    const send = screen.getByTestId<HTMLButtonElement>('start-button')
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'pong' } })
    expect(send.disabled).toBe(true)
    typeFolder('relative/dir')
    expect(send.disabled).toBe(true)
    expect(screen.getByText('The folder must be an absolute path, starting with /.')).toBeTruthy()
    typeFolder('/abs')
    expect(send.disabled).toBe(false)
  })
})

describe('installing an agent from the picker', () => {
  const managed = (install: unknown) =>
    AgentInfo.parse({ id: 'codex', command: 'node', args: [], envDropPatterns: [], strictMode: { via: 'session-mode', modeId: 'read-only' }, installed: false, install })
  const claude = agent('claude', true)

  it('starts the install when the missing agent is clicked, shows the install progress, and selects the agent once it is installed', async () => {
    let current: AgentInfo[] = [claude, managed({ state: 'missing' })]
    const installAgent = vi.fn<Api['installAgent']>(() => {
      current = [claude, managed({ state: 'installing', progress: 'Installing codex-acp: Resolved, downloaded and extracted [4]' })]
      return Promise.resolve(current)
    })
    render(<NewSession api={stubApi({ listAgents: () => Promise.resolve(current), installAgent })} sessions={[]} onCreated={() => undefined} onOpenSession={() => undefined} />)

    await openAgentList()
    expect(screen.getByTestId('agent-option-codex').textContent).toContain('Click to install it')
    fireEvent.click(screen.getByTestId('agent-option-codex'))

    expect(installAgent).toHaveBeenCalledExactlyOnceWith('codex')
    await waitFor(() => { expect(screen.getByTestId('agent-option-codex').textContent).toContain('Resolved, downloaded and extracted [4]') })
    expect(screen.getByTestId('agent-option-codex').textContent).toContain('Installing')

    current = [claude, AgentInfo.parse({ ...managed({ state: 'ready' }), installed: true })]
    await waitFor(() => { expect(screen.getByTestId('agent-option-codex').getAttribute('aria-checked')).toBe('true') }, { timeout: 3000 })
  })

  it('shows the failure text in an alert and lets the user retry', async () => {
    const installAgent = vi.fn<Api['installAgent']>(() => Promise.resolve([claude, managed({ state: 'installing', progress: 'again' })]))
    render(<NewSession api={stubApi({ listAgents: () => Promise.resolve([claude, managed({ state: 'failed', error: 'bun add failed (exit 1): GET registry 404' })]), installAgent })} sessions={[]} onCreated={() => undefined} onOpenSession={() => undefined} />)

    await openAgentList()
    const option = screen.getByTestId('agent-option-codex')
    expect(option.textContent).toContain('Install failed')
    expect(option.querySelector('[role=alert]')?.textContent).toBe('Install failed. bun add failed (exit 1): GET registry 404')
    fireEvent.click(option)
    expect(installAgent).toHaveBeenCalledExactlyOnceWith('codex')
  })

  it('shows the server refusal when the install cannot start', async () => {
    const installAgent = vi.fn<Api['installAgent']>(() => Promise.reject(new Error('codex is not installed by Mishu')))
    render(<NewSession api={stubApi({ listAgents: () => Promise.resolve([claude, managed({ state: 'missing' })]), installAgent })} sessions={[]} onCreated={() => undefined} onOpenSession={() => undefined} />)
    await openAgentList()
    fireEvent.click(screen.getByTestId('agent-option-codex'))
    await screen.findByText('codex is not installed by Mishu')
  })
})

describe('NewSession model picker', () => {
  const modelOption = (current: string, names: Record<string, string> = { 'm-fast': 'Fast', 'm-smart': 'Smart' }): SelectOption => ({
    id: 'model',
    name: 'Model',
    category: 'model',
    source: 'config-option',
    type: 'select',
    currentValue: current,
    options: Object.entries(names).map(([value, name]) => ({ value, name })),
  })
  const bothAgents = () => Promise.resolve([agent('claude', true), agent('codex', true)])
  const created = summary('s9', 'New session', 'idle')

  async function startWith(api: Api) {
    render(<NewSession api={api} sessions={[]} onCreated={() => undefined} onOpenSession={() => undefined} />)
    await screen.findByText('Claude Code')
    typeFolder('/work/app')
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'pong' } })
  }

  it('has no Model row for an agent that never ran, and asks nothing of it', async () => {
    const agentModel = vi.fn<Api['agentModel']>(() => Promise.resolve(null))
    await startWith(stubApi({ agentModel }))
    await waitFor(() => { expect(agentModel).toHaveBeenCalledWith('claude') })

    fireEvent.click(screen.getByTestId('session-settings'))

    expect(screen.queryByTestId('model-picker')).toBeNull()
    expect(screen.getByTestId('session-settings').textContent).not.toContain('Fast')
  })

  it('shows the Model row with the remembered model, names it in the control, and sends no model when none was picked', async () => {
    const createSession = vi.fn<Api['createSession']>(() => Promise.resolve(created))
    await startWith(stubApi({ createSession, agentModel: () => Promise.resolve(modelOption('m-fast')) }))

    fireEvent.click(screen.getByTestId('session-settings'))
    await screen.findByTestId('model-picker')

    expect(screen.getByTestId('model-current').textContent).toBe('Fast')
    expect(screen.getByTestId('session-settings').textContent).toContain('Claude Code, Fast')
    fireEvent.click(screen.getByTestId('start-button'))
    await waitFor(() => { expect(createSession).toHaveBeenCalledOnce() })
    expect(createSession).toHaveBeenCalledWith({ agent: 'claude', cwd: '/work/app' })
  })

  it('sends the picked model with the create request and shows it in the row and the control', async () => {
    const createSession = vi.fn<Api['createSession']>(() => Promise.resolve(created))
    await startWith(stubApi({ createSession, agentModel: () => Promise.resolve(modelOption('m-fast')) }))

    fireEvent.click(screen.getByTestId('session-settings'))
    fireEvent.click(await screen.findByTestId('model-picker'))
    fireEvent.click(screen.getByTestId('config-value-m-smart'))

    expect(screen.getByTestId('model-current').textContent).toBe('Smart')
    expect(screen.getByTestId('session-settings').textContent).toContain('Claude Code, Smart')
    fireEvent.click(screen.getByTestId('start-button'))
    await waitFor(() => { expect(createSession).toHaveBeenCalledOnce() })
    expect(createSession).toHaveBeenCalledWith({ agent: 'claude', cwd: '/work/app', model: 'm-smart' })
  })

  it('drops the pick when the agent changes, and asks the new agent for its own models', async () => {
    const createSession = vi.fn<Api['createSession']>(() => Promise.resolve(created))
    const agentModel = vi.fn<Api['agentModel']>((id) => Promise.resolve(id === 'claude' ? modelOption('m-fast') : modelOption('c-low', { 'c-low': 'Low', 'c-high': 'High' })))
    await startWith(stubApi({ createSession, agentModel, listAgents: bothAgents }))
    fireEvent.click(screen.getByTestId('session-settings'))
    fireEvent.click(await screen.findByTestId('model-picker'))
    fireEvent.click(screen.getByTestId('config-value-m-smart'))

    fireEvent.click(screen.getByTestId('agent-picker'))
    fireEvent.click(screen.getByTestId('agent-option-codex'))
    await waitFor(() => { expect(screen.getByTestId('model-current').textContent).toBe('Low') })
    expect(screen.getByTestId('session-settings').textContent).toContain('Codex, Low')

    fireEvent.click(screen.getByTestId('agent-picker'))
    fireEvent.click(screen.getByTestId('agent-option-claude'))
    await waitFor(() => { expect(screen.getByTestId('model-current').textContent).toBe('Fast') })
    fireEvent.click(screen.getByTestId('start-button'))
    await waitFor(() => { expect(createSession).toHaveBeenCalledOnce() })
    expect(createSession).toHaveBeenCalledWith({ agent: 'claude', cwd: '/work/app' })
  })

  it('shows no model of the previous agent while the new agent has not answered yet', async () => {
    const agentModel = vi.fn<Api['agentModel']>((id) => (id === 'claude' ? Promise.resolve(modelOption('m-fast')) : new Promise<SelectOption | null>(() => undefined)))
    await startWith(stubApi({ agentModel, listAgents: bothAgents }))
    fireEvent.click(screen.getByTestId('session-settings'))
    await screen.findByTestId('model-picker')

    fireEvent.click(screen.getByTestId('agent-picker'))
    fireEvent.click(screen.getByTestId('agent-option-codex'))

    await waitFor(() => { expect(agentModel).toHaveBeenCalledWith('codex') })
    expect(screen.queryByTestId('model-picker')).toBeNull()
    expect(screen.getByTestId('session-settings').textContent).toBe('Codex')
  })

  it('opens the model page from the model-picker shortcut', async () => {
    await startWith(stubApi({ agentModel: () => Promise.resolve(modelOption('m-fast')) }))
    await waitFor(() => { expect(screen.getByTestId('session-settings').textContent).toContain('Claude Code, Fast') })

    act(() => { requestModelPicker() })

    expect(await screen.findByTestId('config-menu-model')).toBeTruthy()
  })
})
