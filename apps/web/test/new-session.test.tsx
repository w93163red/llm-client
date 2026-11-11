// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentInfo } from '@mishu/protocol'
import type { SessionView } from '@mishu/protocol'
import { createMockApi } from '../src/api/mock.ts'
import type { Api } from '../src/api/client.ts'
import { NewSession } from '../src/components/NewSession.tsx'
import { newSessionDefaults } from '../src/sessions/newSession.ts'
import { summary } from './fixtures.ts'

afterEach(cleanup)

const agent = (id: 'claude' | 'codex' | 'dsh' | 'fake', installed: boolean) =>
  AgentInfo.parse({ id, command: `${id}-acp`, args: [], envDropPatterns: [], strictMode: { via: 'session-mode', modeId: 'default' }, installed })

function stubApi(over: Partial<Api> = {}): Api {
  return {
    ...createMockApi(),
    listAgents: () => Promise.resolve([agent('claude', true), agent('codex', false)]),
    ...over,
  }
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
    render(<NewSession api={stubApi({ createSession, prompt })} sessions={[]} onCreated={onCreated} />)

    await screen.findByText('Claude Code')
    fireEvent.change(screen.getByLabelText('Folder'), { target: { value: '/work/app' } })
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'pong' } })
    fireEvent.click(screen.getByTestId('start-button'))

    await waitFor(() => { expect(onCreated).toHaveBeenCalledExactlyOnceWith(created) })
    expect(createSession).toHaveBeenCalledExactlyOnceWith({ agent: 'claude', cwd: '/work/app' })
    expect(prompt).toHaveBeenCalledExactlyOnceWith('s9', 'pong')
  })

  it('asks the agent to use its strict mode when Ask before edits is on, and sends no mode otherwise', async () => {
    const createSession = vi.fn<Api['createSession']>(() => Promise.resolve(summary('s9', 'New session', 'idle')))
    const strictCodex = AgentInfo.parse({ id: 'codex', command: 'codex-acp', args: [], envDropPatterns: [], strictMode: { via: 'session-mode', modeId: 'read-only' }, installed: true })
    render(<NewSession api={stubApi({ createSession, listAgents: () => Promise.resolve([strictCodex]) })} sessions={[]} onCreated={() => undefined} />)

    await screen.findByText('Codex')
    fireEvent.change(screen.getByLabelText('Folder'), { target: { value: '/work/app' } })
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'edit it' } })
    const toggle = screen.getByTestId('strict-toggle')
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByTestId('start-button'))

    await waitFor(() => { expect(createSession).toHaveBeenCalledOnce() })
    expect(createSession).toHaveBeenCalledWith({ agent: 'codex', cwd: '/work/app', agentMode: 'read-only' })
  })

  it('hides Ask before edits for an agent whose strict mode is not a session mode', async () => {
    const opencode = AgentInfo.parse({ id: 'fake', command: 'fake', args: [], envDropPatterns: [], strictMode: { via: 'agent-config' }, installed: true })
    render(<NewSession api={stubApi({ listAgents: () => Promise.resolve([opencode]) })} sessions={[]} onCreated={() => undefined} />)

    await screen.findByTestId('agent-picker')
    expect(screen.queryByTestId('strict-toggle')).toBeNull()
  })

  it('lists an agent that is not installed as disabled with the reason, and does not select it', async () => {
    render(<NewSession api={stubApi()} sessions={[]} onCreated={() => undefined} />)
    fireEvent.click(await screen.findByTestId('agent-picker'))

    const option = screen.getByTestId('agent-option-codex')
    expect(option.textContent).toContain('Not installed')
    expect(option.textContent).toContain('codex-acp is not installed on this machine')
    expect(option.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(option)
    expect(screen.getByTestId('agent-picker').textContent).toContain('Claude Code')
  })

  it('keeps the text and shows the server message when creating the session fails', async () => {
    const createSession = vi.fn<Api['createSession']>(() => Promise.reject(new Error('claude-acp is not installed')))
    const onCreated = vi.fn()
    render(<NewSession api={stubApi({ createSession })} sessions={[]} onCreated={onCreated} />)

    await screen.findByText('Claude Code')
    fireEvent.change(screen.getByLabelText('Folder'), { target: { value: '/work/app' } })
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
    render(<NewSession api={stubApi({ createSession, prompt })} sessions={[]} onCreated={onCreated} />)

    await screen.findByText('Claude Code')
    fireEvent.change(screen.getByLabelText('Folder'), { target: { value: '/work/app' } })
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'pong' } })
    fireEvent.click(screen.getByTestId('start-button'))
    await screen.findByRole('alert')
    fireEvent.click(screen.getByTestId('start-button'))

    await waitFor(() => { expect(onCreated).toHaveBeenCalledOnce() })
    expect(createSession).toHaveBeenCalledOnce()
    expect(prompt).toHaveBeenCalledTimes(2)
  })

  it('blocks sending until the folder is an absolute path and the message is not empty', async () => {
    render(<NewSession api={stubApi()} sessions={[]} onCreated={() => undefined} />)
    await screen.findByText('Claude Code')
    const send = screen.getByTestId<HTMLButtonElement>('start-button')
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'pong' } })
    expect(send.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Folder'), { target: { value: 'relative/dir' } })
    expect(send.disabled).toBe(true)
    expect(screen.getByText('The folder must be an absolute path, starting with /.')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Folder'), { target: { value: '/abs' } })
    expect(send.disabled).toBe(false)
  })
})
