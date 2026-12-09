import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { A2UI_VERSION, formatActionMessage, TranscriptEvent } from '@mishu/protocol'
import { api, readFrames, removeDir, startServer, tempDir, waitFor } from './helpers.ts'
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

const CATALOG = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json'
const FORM = {
  messages: [
    {
      version: A2UI_VERSION,
      createSurface: {
        surfaceId: 'form',
        catalogId: CATALOG,
        components: [
          { id: 'root', component: 'Column', children: ['go'] },
          { id: 'label', component: 'Text', text: 'Go' },
          { id: 'go', component: 'Button', child: 'label', action: { event: { name: 'go', context: {} } } },
        ],
      },
    },
  ],
}
const ACTION = { name: 'go', surfaceId: 'form', sourceComponentId: 'go', context: { a: 1 } }

describe('POST /api/a2ui/sessions/:id/actions', () => {
  it('sends the action to an idle session as the next user message and refuses what the session does not show', async () => {
    if (!server) throw new Error('no server')
    const { json } = await api(server, 'POST', '/api/sessions', { agent: 'fake', cwd: '/work', title: 'ui' })
    const id = (json as { id: string }).id
    expect((await api(server, 'POST', `/api/a2ui/sessions/${id}/actions`, ACTION)).status).toBe(409)

    await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: `call show_ui ${JSON.stringify(FORM)}` })
    await waitFor(async () => ((await api(server as MishuServer, 'GET', '/api/sessions')).json as { sessions: { id: string; status: string }[] }).sessions.find((s) => s.id === id)?.status === 'idle', 'the session to be idle')

    const sent = await api(server, 'POST', `/api/a2ui/sessions/${id}/actions`, ACTION)
    expect(sent).toEqual({ status: 202, json: { ok: true } })
    await waitFor(async () => ((await api(server as MishuServer, 'GET', '/api/sessions')).json as { sessions: { id: string; status: string }[] }).sessions.find((s) => s.id === id)?.status === 'idle', 'the action turn to end')

    expect((await api(server, 'POST', `/api/a2ui/sessions/nobody/actions`, ACTION)).status).toBe(404)
    expect((await api(server, 'POST', `/api/a2ui/sessions/${id}/actions`, { surfaceId: 'form', sourceComponentId: 'go', context: {} })).status).toBe(400)
  })

  it('stores the summary on the user message for a reload, leaves the text the agent receives unchanged, and refuses an oversize one', async () => {
    if (!server) throw new Error('no server')
    const { json } = await api(server, 'POST', '/api/sessions', { agent: 'fake', cwd: '/work', title: 'ui' })
    const id = (json as { id: string }).id
    await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: `call show_ui ${JSON.stringify(FORM)}` })
    const idle = async () => ((await api(server as MishuServer, 'GET', '/api/sessions')).json as { sessions: { id: string; status: string }[] }).sessions.find((s) => s.id === id)?.status === 'idle'
    await waitFor(idle, 'the session to be idle')
    const summary = { label: 'Go', fields: [{ label: 'Count', value: '1' }] }

    expect((await api(server, 'POST', `/api/a2ui/sessions/${id}/actions`, { ...ACTION, summary })).status).toBe(202)
    await waitFor(idle, 'the action turn to end')
    expect((await api(server, 'POST', `/api/a2ui/sessions/${id}/actions`, { ...ACTION, summary: { label: 'x'.repeat(201), fields: [] } })).status).toBe(400)
    expect((await api(server, 'POST', `/api/a2ui/sessions/${id}/actions`, { ...ACTION, summary: { fields: Array.from({ length: 21 }, () => ({ value: 'v' })) } })).status).toBe(400)

    const actedIn = (frames: readonly { readonly data?: string }[]) => frames.flatMap(({ data }) => {
      const event = data === undefined ? undefined : TranscriptEvent.safeParse(JSON.parse(data))
      return event?.success === true && event.data.kind === 'user' && event.data.origin === 'a2ui' ? [event.data] : []
    })
    const acted = actedIn(await readFrames(server, `/api/sessions/${id}/events`, (frames) => actedIn(frames).length > 0))
    expect(acted).toHaveLength(1)
    expect(acted[0]?.actionSummary).toEqual(summary)
    expect(acted[0]?.text).toBe(formatActionMessage(ACTION))
    expect(acted[0]?.text).not.toContain('Count')
  })

  it('is closed when the a2ui plugin is off', async () => {
    if (!server) throw new Error('no server')
    const { json } = await api(server, 'POST', '/api/sessions', { agent: 'fake', cwd: '/work', title: 'ui' })
    await api(server, 'POST', '/api/plugins/a2ui/disable', {})

    expect((await api(server, 'POST', `/api/a2ui/sessions/${(json as { id: string }).id}/actions`, ACTION)).status).toBe(404)
  })
})
