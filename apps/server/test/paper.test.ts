import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PaperRunResponse, PaperRunsResponse, PaperSettingsResponse, PaperUploadResponse } from '@mishu/protocol'
import type { MishuServer } from '../src/index.ts'
import { api, removeDir, startServer, tempDir, waitFor } from './helpers.ts'

const FIXTURE_UPSTREAM = join(import.meta.dirname, '..', '..', '..', 'plugins', 'paper-pipeline', 'test', 'fixtures', 'upstream')
let dir = ''
let server: MishuServer | undefined

beforeEach(async () => {
  dir = await tempDir()
})
afterEach(async () => {
  await server?.close()
  server = undefined
  await removeDir(dir)
})

async function launch(): Promise<MishuServer> {
  server = await startServer(dir)
  return server
}

async function upload(target: MishuServer, body: string, type = 'application/pdf') {
  const response = await fetch(`${target.url}/api/paper/uploads`, { method: 'POST', body, headers: { 'content-type': type } })
  return { status: response.status, json: await response.json() }
}

describe('the paper routes', () => {
  it('ship the plugin as a builtin with its rail entry, its settings page and the A.2 role table', async () => {
    const target = await launch()

    const rail = await api(target, 'GET', '/api/slots/rail.entry')
    expect(rail.json).toMatchObject({ entries: [{ plugin: 'paper-pipeline', id: 'runs', payload: { label: 'Paper runs', icon: 'file-text' } }] })
    const tabs = await api(target, 'GET', '/api/slots/panel.tab')
    expect(tabs.json).toMatchObject({ entries: expect.arrayContaining([expect.objectContaining({ plugin: 'paper-pipeline', id: 'run', payload: { label: 'Run', visibleFor: 'team' } })]) as unknown })
    const settingsSlot = await api(target, 'GET', '/api/slots/settings.section')
    expect(settingsSlot.json).toMatchObject({ entries: expect.arrayContaining([expect.objectContaining({ plugin: 'paper-pipeline', id: 'settings' })]) as unknown })
    const { settings } = PaperSettingsResponse.parse((await api(target, 'GET', '/api/paper/settings')).json)
    expect([settings.upstream, settings.runAgent, settings.roles.enhancer, settings.roles.reviewer]).toEqual([join(dir, 'skill-sources', 'paper-auto-research'), 'claude', 'claude', 'opencode'])
  })

  it('start a run from an uploaded PDF at the pipeline start and refuse a stage field', async () => {
    const target = await launch()
    await api(target, 'POST', '/api/paper/settings', { upstream: FIXTURE_UPSTREAM, runAgent: 'fake' })

    expect((await upload(target, 'not a pdf')).status).toBe(400)
    expect((await upload(target, '%PDF-1.4', 'text/plain')).status).toBe(400)
    const uploaded = await upload(target, '%PDF-1.4 the target\n')
    expect(uploaded.status).toBe(201)
    const { upload: id } = PaperUploadResponse.parse(uploaded.json)

    const staged = await api(target, 'POST', '/api/paper/runs', { target: { kind: 'upload', upload: id }, stage: 'draft' })
    expect(staged.status).toBe(400)
    const created = await api(target, 'POST', '/api/paper/runs', { target: { kind: 'upload', upload: id, name: 'target.pdf' }, venue: 'icse2027' })
    expect(created.status).toBe(201)
    const { run } = PaperRunResponse.parse(created.json)

    expect([run.title, run.venue, run.upstream, run.dir]).toEqual(['target.pdf', 'icse2027', FIXTURE_UPSTREAM, join(dir, 'paper-pipeline', 'runs', run.id)])
    expect(await readdir(join(run.dir, 'target'))).toEqual([`${id}.pdf`])
    expect(await readFile(join(run.dir, 'target', `${id}.pdf`), 'utf8')).toBe('%PDF-1.4 the target\n')
    await waitFor(async () => PaperRunResponse.parse((await api(target, 'GET', `/api/paper/runs/${run.id}`)).json).run.status === 'finished', 'the run to finish')
    expect(PaperRunsResponse.parse((await api(target, 'GET', '/api/paper/runs')).json).runs.map((r) => r.id)).toEqual([run.id])
    const registry = JSON.parse(await readFile(join(dir, 'paper-pipeline', 'runs.json'), 'utf8')) as { runs: { id: string; session: string }[] }
    expect(registry.runs.map((r) => [r.id, r.session])).toEqual([[run.id, run.session]])
    expect((await api(target, 'POST', `/api/paper/runs/${run.id}/gates/budget`, { kind: 'budget', by: 1, reason: 'x' })).status).toBe(404)
  })

  it('answer 404 when the plugin is off, and an unknown run with 404', async () => {
    const target = await launch()
    expect((await api(target, 'GET', '/api/paper/runs/nope')).json).toEqual({ error: { code: 'not-found', message: 'no paper run nope' } })

    await api(target, 'POST', '/api/plugins/paper-pipeline/disable')

    expect(await api(target, 'GET', '/api/paper/runs')).toEqual({ status: 404, json: { error: { code: 'not-found', message: 'the paper-pipeline plugin is not running' } } })
    expect((await api(target, 'GET', '/api/slots/rail.entry')).json).toEqual({ slot: 'rail.entry', entries: [] })
  })
})
