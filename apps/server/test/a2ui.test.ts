import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { A2UI_VERSION } from '@mishu/protocol'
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

  it('is closed when the a2ui plugin is off', async () => {
    if (!server) throw new Error('no server')
    const { json } = await api(server, 'POST', '/api/sessions', { agent: 'fake', cwd: '/work', title: 'ui' })
    await api(server, 'POST', '/api/plugins/a2ui/disable', {})

    expect((await api(server, 'POST', `/api/a2ui/sessions/${(json as { id: string }).id}/actions`, ACTION)).status).toBe(404)
  })
})
