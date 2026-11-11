import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SessionView, SlotResponse } from '@mishu/protocol'
import type { MishuServer } from '../src/index.ts'
import { api, removeDir, startServer, tempDir, waitFor } from './helpers.ts'

let dir = ''
let server: MishuServer
beforeEach(async () => {
  dir = await tempDir()
  server = await startServer(dir)
})
afterEach(async () => {
  await server.close()
  await removeDir(dir)
})

describe('skill review routes', () => {
  it('returns the defaults and the library path under the data dir', async () => {
    const { status, json } = await api(server, 'GET', '/api/skill-review/settings')
    expect(status).toBe(200)
    expect(json).toMatchObject({ settings: { enabled: true, threshold: 15, style: 'inline', library: join(dir, 'skills'), bodyLimit: 24000, refsLimit: 40000 } })
  })

  it('updates part of the settings, shows them in the settings.section slot, and rejects a bad value with 400', async () => {
    const updated = await api(server, 'POST', '/api/skill-review/settings', { threshold: 4, style: 'fork' })
    expect(updated.status).toBe(200)
    expect(updated.json).toMatchObject({ settings: { threshold: 4, style: 'fork', enabled: true } })

    const slot = SlotResponse.parse((await api(server, 'GET', '/api/slots/settings.section')).json)
    expect(slot.entries).toHaveLength(1)
    expect(slot.entries[0]).toMatchObject({ plugin: 'skill-review', id: 'self-improvement', payload: { settings: { threshold: 4 } } })

    const bad = await api(server, 'POST', '/api/skill-review/settings', { threshold: 0 })
    expect(bad.status).toBe(400)
    expect(bad.json).toMatchObject({ error: { code: 'bad-request' } })
  })

  it('reviews a session over HTTP and lists the result in the log and the skill table', async () => {
    await api(server, 'POST', '/api/skill-review/settings', { threshold: 3 })
    const created = await api(server, 'POST', '/api/sessions', { agent: 'fake', cwd: '/work' })
    const id = SessionView.parse(created.json).id

    await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: 'tools 4' })
    await waitFor(async () => ((await api(server, 'GET', `/api/skill-review/log?session=${id}`)).json as { entries: unknown[] }).entries.length === 1, 'the review')

    const log = await api(server, 'GET', `/api/skill-review/log?session=${id}`)
    expect(log.json).toMatchObject({ entries: [{ session: id, toolCalls: 4, line: 'Skill review: nothing saved' }] })
    expect((await api(server, 'GET', '/api/skill-review/log?session=nope')).json).toEqual({ entries: [] })
    await waitFor(async () => ((await api(server, 'GET', '/api/skill-review/state')).json as { running: string | null }).running === null, 'the runner to be free')
    expect((await api(server, 'GET', '/api/skill-review/state')).json).toEqual({ running: null, queued: [] })
  })

  it('lists library skills as yours until an auto-update switch is changed', async () => {
    await mkdir(join(dir, 'skills', 'release-checklist'), { recursive: true })
    await writeFile(join(dir, 'skills', 'release-checklist', 'SKILL.md'), '---\nname: release-checklist\n---\nsteps\n')

    const before = await api(server, 'GET', '/api/skill-review/skills')
    expect(before.json).toMatchObject({ skills: [{ name: 'release-checklist', owner: 'user', autoUpdate: false }] })

    const changed = await api(server, 'POST', '/api/skill-review/skills/release-checklist', { autoUpdate: true })
    expect(changed.json).toMatchObject({ skill: { name: 'release-checklist', owner: 'user', autoUpdate: true } })
    expect((await api(server, 'POST', '/api/skill-review/skills/missing', { autoUpdate: true })).status).toBe(404)
    expect((await api(server, 'POST', '/api/skill-review/skills/release-checklist', { autoUpdate: 'yes' })).status).toBe(400)
  })
})
