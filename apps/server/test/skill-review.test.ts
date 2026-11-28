import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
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
    expect(slot.entries.map((entry) => entry.plugin)).toEqual(['skill-review', 'writing', 'paper-pipeline'])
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

describe('adopting a skill folder and restoring it', () => {
  const VOICE = 'Short sentences.\n'

  async function folder(): Promise<string> {
    const path = join(dir, 'zcode', 'paper-writing')
    await mkdir(join(path, 'author_profile'), { recursive: true })
    await writeFile(join(path, 'SKILL.md'), '---\nname: paper-writing\n---\nbody\n')
    await writeFile(join(path, 'author_profile', 'voice.md'), VOICE)
    return path
  }

  it('adopts a folder by path, lists it with its real path and links it into both agent folders', async () => {
    const path = await folder()

    const adopted = await api(server, 'POST', '/api/skill-review/adopt', { path })

    expect(adopted.status).toBe(200)
    expect(adopted.json).toMatchObject({ skill: { name: 'paper-writing', owner: 'user', autoUpdate: false, adoptedFrom: await realpath(path), ownerFrom: 'mishu' } })
    for (const agentFolder of [join(dir, 'home', '.claude', 'skills'), join(dir, 'home', '.agents', 'skills')]) {
      expect(await realpath(join(agentFolder, 'paper-writing'))).toBe(await realpath(path))
    }
    expect((await api(server, 'GET', '/api/skill-review/skills')).json).toMatchObject({ skills: [{ name: 'paper-writing', adoptedFrom: await realpath(path) }] })
  })

  it('answers 400 for a folder that is not a skill and 404 for a path that is not there', async () => {
    await mkdir(join(dir, 'empty'))
    expect((await api(server, 'POST', '/api/skill-review/adopt', { path: join(dir, 'empty') })).status).toBe(400)
    expect((await api(server, 'POST', '/api/skill-review/adopt', { path: join(dir, 'nope') })).status).toBe(404)
    expect((await api(server, 'POST', '/api/skill-review/adopt', { name: 'x' })).status).toBe(400)
  })

  it('releases an adopted skill, keeps its files, and refuses a skill that lives in the library', async () => {
    const path = await folder()
    await api(server, 'POST', '/api/skill-review/adopt', { path })
    await mkdir(join(dir, 'skills', 'own'), { recursive: true })
    await writeFile(join(dir, 'skills', 'own', 'SKILL.md'), '---\nname: own\n---\nx\n')

    expect((await api(server, 'DELETE', '/api/skill-review/adopted/own')).status).toBe(400)
    expect((await api(server, 'DELETE', '/api/skill-review/adopted/paper-writing')).json).toEqual({ released: 'paper-writing' })

    expect((await api(server, 'DELETE', '/api/skill-review/adopted/paper-writing')).status).toBe(404)
    expect(await readFile(join(path, 'author_profile', 'voice.md'), 'utf8')).toBe(VOICE)
    expect(((await api(server, 'GET', '/api/skill-review/skills')).json as { skills: { name: string }[] }).skills.map((skill) => skill.name)).toEqual(['own'])
  })

  it('lists no snapshots at first and answers 404 when restoring one that is not there', async () => {
    await api(server, 'POST', '/api/skill-review/adopt', { path: await folder() })

    expect((await api(server, 'GET', '/api/skill-review/snapshots')).json).toEqual({ snapshots: [] })
    expect((await api(server, 'POST', '/api/skill-review/snapshots/restore', { skill: 'paper-writing', id: '20261113T100000000Z' })).status).toBe(404)
    expect((await api(server, 'POST', '/api/skill-review/snapshots/restore', { skill: 'paper-writing', id: 'x' })).status).toBe(400)
    expect((await api(server, 'POST', '/api/skill-review/snapshots/restore', { skill: 'paper-writing' })).status).toBe(400)
  })

  it('keeps the folder from before a review and puts it back on request', async () => {
    const path = await folder()
    const planFile = join(dir, 'plan.json')
    await writeFile(planFile, JSON.stringify([{ path: join(dir, 'skills', 'paper-writing', 'author_profile', 'voice.md'), content: 'Changed.\n' }]))
    await server.close()
    server = await startServer(dir, { env: { ...process.env, HOME: join(dir, 'home'), CLAUDE_CONFIG_DIR: join(dir, 'home', '.claude'), PI_CODING_AGENT_DIR: join(dir, 'home', '.pi', 'agent'), MISHU_DEV_FAKE_AGENT: '1', MISHU_FAKE_REVIEW_PLAN: planFile } })
    await api(server, 'POST', '/api/skill-review/adopt', { path })
    await api(server, 'POST', '/api/skill-review/skills/paper-writing', { autoUpdate: true })
    await api(server, 'POST', '/api/skill-review/settings', { threshold: 2 })

    const session = await api(server, 'POST', '/api/sessions', { agent: 'fake', cwd: dir })
    const { id } = SessionView.parse(session.json)
    await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: 'tools 3' })
    await waitFor(async () => ((await api(server, 'GET', `/api/skill-review/log?session=${id}`)).json as { entries: unknown[] }).entries.length === 1, 'the review')

    const listed = (await api(server, 'GET', '/api/skill-review/snapshots')).json as { snapshots: { skill: string; id: string; session: string }[] }
    expect(listed.snapshots).toMatchObject([{ skill: 'paper-writing', session: id }])
    expect(await readFile(join(path, 'author_profile', 'voice.md'), 'utf8')).toBe('Changed.\n')

    const restored = await api(server, 'POST', '/api/skill-review/snapshots/restore', { skill: 'paper-writing', id: listed.snapshots[0]?.id })
    expect(restored.status).toBe(200)
    expect(restored.json).toMatchObject({ restored: { id: listed.snapshots[0]?.id }, backup: { reason: 'before-restore' } })
    expect(await readFile(join(path, 'author_profile', 'voice.md'), 'utf8')).toBe(VOICE)
  })
})

describe('the skill-review topic of /api/events', () => {
  const frames = (until: (seen: readonly { event?: string; data?: string }[]) => boolean) => readFrames(server, '/api/events', until)
  const reviewFrames = (seen: readonly { event?: string; data?: string }[]) => seen.filter((f) => f.event === 'skill-review').map((f) => JSON.parse(f.data ?? 'null') as { settings: { threshold: number }; skills: { name: string; autoUpdate: boolean }[]; snapshots: { id: string; skill: string; session: string | null; reason: string }[] } | null)

  it('pushes where each agent, Pi included, reads skills from, and a settings default that publishes to Pi', async () => {
    const seen = await frames((all) => all.some((f) => f.event === 'skill-review'))
    const frame = JSON.parse(seen.find((f) => f.event === 'skill-review')?.data ?? 'null') as { settings: { publishTo: string[] }; agentFolders: { agent: string; reads: string[] }[] }

    const pi = join(dir, 'home', '.pi', 'agent', 'skills')
    expect(frame.agentFolders.find((row) => row.agent === 'pi')?.reads).toEqual([pi, join(dir, 'home', '.agents', 'skills')])
    expect(frame.settings.publishTo).toContain(pi)
  })

  it('pushes an adopted skill and a copy kept for it', async () => {
    const path = join(dir, 'zcode', 'paper-writing')
    await mkdir(path, { recursive: true })
    await writeFile(join(path, 'SKILL.md'), '---\nname: paper-writing\n---\nbody\n')
    await api(server, 'POST', '/api/skill-review/adopt', { path })

    const seen = reviewFrames(await frames((all) => all.some((f) => f.event === 'skill-review' && (f.data ?? '').includes('paper-writing'))))

    expect(seen.at(-1)).toMatchObject({ skills: [{ name: 'paper-writing', adoptedFrom: await realpath(path) }], snapshots: [] })
  })

  it('pushes the copy a review kept, and a stream opened right after a restore already shows its copy', async () => {
    const path = join(dir, 'zcode', 'paper-writing')
    await mkdir(join(path, 'author_profile'), { recursive: true })
    await writeFile(join(path, 'SKILL.md'), '---\nname: paper-writing\n---\nbody\n')
    await writeFile(join(path, 'author_profile', 'voice.md'), 'Short sentences.\n')
    const planFile = join(dir, 'plan.json')
    await writeFile(planFile, JSON.stringify([{ path: join(dir, 'skills', 'paper-writing', 'author_profile', 'voice.md'), content: 'Changed.\n' }]))
    await server.close()
    server = await startServer(dir, { env: { ...process.env, HOME: join(dir, 'home'), CLAUDE_CONFIG_DIR: join(dir, 'home', '.claude'), PI_CODING_AGENT_DIR: join(dir, 'home', '.pi', 'agent'), MISHU_DEV_FAKE_AGENT: '1', MISHU_FAKE_REVIEW_PLAN: planFile } })
    await api(server, 'POST', '/api/skill-review/adopt', { path })
    await api(server, 'POST', '/api/skill-review/skills/paper-writing', { autoUpdate: true })
    await api(server, 'POST', '/api/skill-review/settings', { threshold: 2 })
    const { id } = SessionView.parse((await api(server, 'POST', '/api/sessions', { agent: 'fake', cwd: dir })).json)
    await api(server, 'POST', `/api/sessions/${id}/prompt`, { text: 'tools 3' })

    const kept = reviewFrames(await frames((all) => reviewFrames(all).some((frame) => (frame?.snapshots.length ?? 0) === 1)))
    const snapshot = kept.at(-1)?.snapshots[0]
    expect(snapshot).toMatchObject({ skill: 'paper-writing', session: id, reason: 'review' })
    await waitFor(async () => ((await api(server, 'GET', '/api/skill-review/state')).json as { running: string | null }).running === null, 'the runner to be free')

    await api(server, 'POST', '/api/skill-review/snapshots/restore', { skill: 'paper-writing', id: snapshot?.id })

    const restored = reviewFrames(await frames((all) => all.some((f) => f.event === 'skill-review')))
    expect(restored[0]?.snapshots.map((s) => s.reason)).toEqual(['before-restore', 'review'])
  })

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
