import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SessionView, SlotResponse } from '@mishu/protocol'
import type { MishuServer } from '../src/index.ts'
import { api, readFrames, removeDir, startServer, tempDir, waitFor } from './helpers.ts'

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
    expect(slot.entries.map((entry) => entry.plugin)).toEqual(['skill-review', 'writing'])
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

describe('the skill-review topic of /api/events', () => {
  const frames = (until: (seen: readonly { event?: string; data?: string }[]) => boolean) => readFrames(server, '/api/events', until)
  const reviewFrames = (seen: readonly { event?: string; data?: string }[]) => seen.filter((f) => f.event === 'skill-review').map((f) => JSON.parse(f.data ?? 'null') as { settings: { threshold: number }; skills: { name: string; autoUpdate: boolean }[] } | null)

  it('opens with the settings, the log and the skill table', async () => {
    await mkdir(join(dir, 'skills', 'release-checklist'), { recursive: true })
    await writeFile(join(dir, 'skills', 'release-checklist', 'SKILL.md'), '---\nname: release-checklist\n---\nsteps\n')
    await server.close()
    server = await startServer(dir)
    const seen = reviewFrames(await frames((all) => all.some((f) => f.event === 'skill-review')))
    expect(seen[0]).toMatchObject({ settings: { threshold: 15, library: join(dir, 'skills') }, log: [], skills: [{ name: 'release-checklist', owner: 'user', autoUpdate: false }] })
  })

  it('pushes a settings change and an auto-update change made through the routes', async () => {
    await mkdir(join(dir, 'skills', 'release-checklist'), { recursive: true })
    await writeFile(join(dir, 'skills', 'release-checklist', 'SKILL.md'), '---\nname: release-checklist\n---\nsteps\n')
    const switchedAfterSettings = (all: readonly { event?: string; data?: string }[]) => {
      const seen = reviewFrames(all)
      const settled = seen.findIndex((f) => f?.settings.threshold === 4 && f.skills[0]?.autoUpdate === false)
      return settled !== -1 && seen.slice(settled).some((f) => f?.skills[0]?.autoUpdate === true)
    }
    const watching = frames(switchedAfterSettings)
    await new Promise((resolve) => setTimeout(resolve, 150))
    await api(server, 'POST', '/api/skill-review/settings', { threshold: 4 })
    await new Promise((resolve) => setTimeout(resolve, 600))
    await api(server, 'POST', '/api/skill-review/skills/release-checklist', { autoUpdate: true })
    expect(reviewFrames(await watching).at(-1)).toMatchObject({ settings: { threshold: 4 }, skills: [{ name: 'release-checklist', autoUpdate: true }] })
  })

  it('a stream opened right after a change is answered already shows it', async () => {
    await mkdir(join(dir, 'skills', 'release-checklist'), { recursive: true })
    await writeFile(join(dir, 'skills', 'release-checklist', 'SKILL.md'), '---\nname: release-checklist\n---\nsteps\n')
    for (let threshold = 20; threshold < 26; threshold++) {
      await api(server, 'POST', '/api/skill-review/settings', { threshold })
      const first = reviewFrames(await frames((all) => all.some((f) => f.event === 'skill-review')))[0]
      expect(first?.settings.threshold).toBe(threshold)
    }
    await api(server, 'POST', '/api/skill-review/skills/release-checklist', { autoUpdate: true })
    expect(reviewFrames(await frames((all) => all.some((f) => f.event === 'skill-review')))[0]?.skills[0]?.autoUpdate).toBe(true)
  })

  it('pushes a skill that appears in the library without any request', async () => {
    const watching = frames((all) => reviewFrames(all).some((f) => f?.skills.some((skill) => skill.name === 'from-disk') === true))
    await new Promise((resolve) => setTimeout(resolve, 150))
    await mkdir(join(dir, 'skills', 'from-disk'), { recursive: true })
    await writeFile(join(dir, 'skills', 'from-disk', 'SKILL.md'), '---\nname: from-disk\n---\nsteps\n')
    expect(reviewFrames(await watching).at(-1)).toMatchObject({ skills: [{ name: 'from-disk', owner: 'user' }] })
  })

  it('pushes a null frame when the plugin is turned off, and the settings again when it is back', async () => {
    const watching = frames((all) => reviewFrames(all).length >= 3)
    await new Promise((resolve) => setTimeout(resolve, 150))
    await api(server, 'POST', '/api/plugins/skill-review/disable', {})
    await new Promise((resolve) => setTimeout(resolve, 150))
    await api(server, 'POST', '/api/plugins/skill-review/enable', {})
    const seen = reviewFrames(await watching)
    expect(seen.map((f) => (f === null ? 'null' : 'frame'))).toEqual(['frame', 'null', 'frame'])
  })
})
