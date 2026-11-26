import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { api, removeDir, startServer, tempDir, waitFor } from './helpers.ts'
import type { MishuServer } from '../src/index.ts'

let dir = ''
let server: MishuServer | undefined

beforeEach(async () => {
  dir = await tempDir()
  server = await startServer(dir)
})
afterEach(async () => {
  await server?.close()
  await removeDir(dir)
})

async function status(id: string): Promise<string> {
  const { json } = await api(server as MishuServer, 'GET', '/api/sessions')
  const sessions = (json as { sessions: { id: string; status: string }[] }).sessions
  return sessions.find((s) => s.id === id)?.status ?? 'missing'
}

describe('agent-comms over the HTTP API', () => {
  it('shows the team tree and the delivered message queue after one agent hands work to another', async () => {
    if (!server) throw new Error('no server')
    const created = await api(server, 'POST', '/api/sessions', { agent: 'fake', cwd: '/work', title: 'lead' })
    const lead = (created.json as { id: string }).id
    await api(server, 'POST', `/api/sessions/${lead}/prompt`, { text: `call assign ${JSON.stringify({ agent: 'fake', prompt: 'pong' })}` })

    await waitFor(async () => {
      const { json } = await api(server as MishuServer, 'GET', '/api/comms/messages')
      return (json as { messages: { state: string }[] }).messages.some((m) => m.state === 'delivered')
    }, 'the result message to be delivered')
    await waitFor(async () => (await status(lead)) === 'idle', 'the lead to be idle again')

    const teams = await api(server, 'GET', '/api/comms/teams')
    expect(teams.status).toBe(200)
    expect(teams.json).toMatchObject({ teams: [{ id: lead, title: 'lead', depth: 0, children: [{ agent: 'fake', depth: 1, title: 'Assignment: pong', via: 'assign', prompt: 'pong', children: [] }] }] })
    const messages = await api(server, 'GET', `/api/comms/messages?session=${lead}`)
    expect(messages.json).toMatchObject({ messages: [{ to: lead, kind: 'result', state: 'delivered', text: 'pong' }] })
    expect(await api(server, 'GET', '/api/comms/messages?session=nobody')).toEqual({ status: 200, json: { messages: [] } })
  })

  it('serves the bridge widget on the sessions.widget slot', async () => {
    if (!server) throw new Error('no server')
    const slot = await api(server, 'GET', '/api/slots/sessions.widget')
    expect(slot.json).toEqual({ slot: 'sessions.widget', entries: [{ plugin: 'agent-comms', id: 'bridge', order: 0, payload: {} }] })
  })

  it('contributes the Tasks and Messages panel tabs and the child-count chip', async () => {
    if (!server) throw new Error('no server')
    const tabs = await api(server, 'GET', '/api/slots/panel.tab')
    expect(tabs.json).toEqual({
      slot: 'panel.tab',
      entries: [
        { plugin: 'writing', id: 'pdf', order: 4, payload: { label: 'PDF' } },
        { plugin: 'writing', id: 'latex', order: 5, payload: { label: 'LaTeX' } },
        { plugin: 'writing', id: 'markdown', order: 6, payload: { label: 'Markdown' } },
        { plugin: 'agent-comms', id: 'tasks', order: 10, payload: { label: 'Tasks' } },
        { plugin: 'agent-comms', id: 'messages', order: 11, payload: { label: 'Messages' } },
        { plugin: 'paper-pipeline', id: 'run', order: 30, payload: { label: 'Run', visibleFor: 'team' } },
      ],
    })
    const chip = await api(server, 'GET', '/api/slots/sessions.children')
    expect(chip.json).toEqual({ slot: 'sessions.children', entries: [{ plugin: 'agent-comms', id: 'children', order: 0, payload: { opens: 'agent-comms/tasks' } }] })
  })
})
