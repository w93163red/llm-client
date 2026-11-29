import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PaperRunResponse, PaperRunsResponse, PaperSettingsResponse, PaperTrajectoryResponse, PaperUploadResponse, SessionsResponse, TranscriptEvent } from '@mishu/protocol'
import { git, makeUpstream } from '../../../plugins/skill-review/test/git-fixture.ts'
import type { MishuServer } from '../src/index.ts'
import { api, readFrames, removeDir, startServer, tempDir, waitFor } from './helpers.ts'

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

  it('let a role and the run chat run on Pi without changing the A.2 defaults of the other roles', async () => {
    const target = await launch()

    const saved = await api(target, 'POST', '/api/paper/settings', { runAgent: 'pi', roles: { drafter: 'pi' } })
    expect(saved.status).toBe(200)

    const { settings } = PaperSettingsResponse.parse((await api(target, 'GET', '/api/paper/settings')).json)
    expect([settings.runAgent, settings.roles.drafter, settings.roles.reviewer, settings.roles.enhancer]).toEqual(['pi', 'pi', 'opencode', 'claude'])
    expect((await api(target, 'POST', '/api/paper/settings', { roles: { drafter: 'gemini' } })).status).toBe(400)
  })

  it('prepares scratch and existing projects without a reference paper or an upstream checkout', async () => {
    const target = await launch()
    await api(target, 'POST', '/api/paper/settings', { runAgent: 'fake' })
    const folder = join(dir, 'study')
    await mkdir(folder)
    await writeFile(join(folder, 'README.md'), '# Prior work')
    const original = await readdir(folder)
    const scratch = await api(target, 'POST', '/api/paper/runs', { source: { kind: 'scratch' }, title: 'New study' })
    const project = await api(target, 'POST', '/api/paper/runs', { source: { kind: 'project', folder, brief: 'Continue the replication.' } })
    expect([scratch.status, project.status]).toEqual([201, 201])
    const fresh = PaperRunResponse.parse(scratch.json).run
    const existing = PaperRunResponse.parse(project.json).run
    expect([fresh.dir, fresh.status, existing.dir, existing.status]).toEqual([join(dir, 'paper-pipeline', 'runs', fresh.id), 'planning', folder, 'planning'])
    expect(await readdir(fresh.dir)).toEqual([])
    expect(await readdir(folder)).toEqual(original)
    expect((await api(target, 'GET', `/api/paper/runs/${existing.id}/trajectory`)).status).toBe(409)
    const sessions = SessionsResponse.parse((await api(target, 'GET', '/api/sessions')).json).sessions
    const session = sessions.find(({ id }) => id === existing.session)
    expect(session).toMatchObject({ cwd: folder, status: 'idle', queuePaused: true, unsent: [{ images: [], draft: true }] })
    expect(session?.unsent[0]?.text).toContain('Continue the replication.')
    expect((await api(target, 'POST', '/api/paper/runs', { source: { kind: 'project', folder: join(folder, 'README.md') } })).status).toBe(400)
    expect((await api(target, 'POST', '/api/paper/runs', { source: { kind: 'project', folder: join(folder, 'missing') } })).status).toBe(400)
    expect((await api(target, 'POST', '/api/paper/runs', { source: { kind: 'project', folder: 'relative/path' } })).status).toBe(400)
    expect((await api(target, 'POST', '/api/paper/runs', { source: { kind: 'scratch' }, target: { kind: 'arxiv', id: '2609.19644' } })).status).toBe(400)

    await target.close()
    const restarted = await launch()
    const runs = PaperRunsResponse.parse((await api(restarted, 'GET', '/api/paper/runs')).json).runs
    expect(runs.map((run) => [run.id, run.status, run.session, run.source])).toEqual([
      [fresh.id, 'planning', fresh.session, { kind: 'scratch' }],
      [existing.id, 'planning', existing.session, { kind: 'project', folder, brief: 'Continue the replication.' }],
    ])
    const saved = SessionsResponse.parse((await api(restarted, 'GET', '/api/sessions')).json).sessions.find(({ id }) => id === existing.session)
    expect(saved).toMatchObject({ cwd: folder, queuePaused: true, unsent: [{ draft: true }] })
    expect(saved?.unsent[0]?.text).toContain('Continue the replication.')
    expect((await api(restarted, 'POST', `/api/sessions/${existing.session}/resume-queue`)).status).toBe(200)
    const sent = (frames: readonly { readonly data?: string }[]) => frames.some(({ data }) => {
      if (data === undefined) return false
      const event = TranscriptEvent.safeParse(JSON.parse(data))
      return event.success && event.data.kind === 'user' && event.data.text.includes('Continue the replication.')
    })
    expect(sent(await readFrames(restarted, `/api/sessions/${existing.session}/events`, sent))).toBe(true)
    const stopped = await api(restarted, 'POST', `/api/paper/runs/${existing.id}/stop`)
    expect(PaperRunResponse.parse(stopped.json).run.status).toBe('stopped')
    expect(await readdir(folder)).toEqual(original)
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

  it('start a run with the budgets the request names and refuse a malformed budget', async () => {
    const target = await launch()
    await api(target, 'POST', '/api/paper/settings', { upstream: FIXTURE_UPSTREAM, runAgent: 'fake' })
    const { upload: id } = PaperUploadResponse.parse((await upload(target, '%PDF-1.4 the target\n')).json)
    const source = { kind: 'upload', upload: id }

    for (const budgets of [{ seed_ideas: -1 }, { seed_ideas: 1.5 }, { 'seed ideas': 2 }, { seed_ideas: '2' }]) {
      expect((await api(target, 'POST', '/api/paper/runs', { target: source, budgets })).status).toBe(400)
    }
    const created = await api(target, 'POST', '/api/paper/runs', { target: source, budgets: { limitation_rounds: 1, seed_ideas: 2 } })
    expect(created.status).toBe(201)
    const { run } = PaperRunResponse.parse(created.json)

    expect(JSON.parse(await readFile(join(run.dir, 'run.json'), 'utf8'))).toEqual({ venue: null, budgets: { limitation_rounds: 1, seed_ideas: 2 } })
  })

  it('run the pipeline from the pull-only clone skill-review keeps of paper-auto-research when no folder is set', async () => {
    const fixture = async (path: string) => readFile(join(FIXTURE_UPSTREAM, path), 'utf8')
    const remote = await makeUpstream(join(dir, 'remote'), {
      'describe.json': await fixture('describe.json'),
      'skills/research-pipeline/SKILL.md': '---\nname: research-pipeline\ndescription: The pipeline.\n---\nRun it.\n',
      'skills/research-pipeline/scripts/pipeline.py': await fixture('skills/research-pipeline/scripts/pipeline.py'),
    })
    const bare = join(dir, 'remote', 'ying-selab', 'paper-auto-research.git')
    await git(dir, 'clone', '--quiet', '--bare', remote.bare, bare)
    const target = await launch()
    expect((await api(target, 'POST', '/api/skill-review/sources', { url: bare })).status).toBe(200)
    await api(target, 'POST', '/api/paper/settings', { runAgent: 'fake' })
    const { upload: id } = PaperUploadResponse.parse((await upload(target, '%PDF-1.4 the target\n')).json)

    const { run } = PaperRunResponse.parse((await api(target, 'POST', '/api/paper/runs', { target: { kind: 'upload', upload: id } })).json)

    expect(run.upstream).toBe(join(dir, 'skill-sources', 'paper-auto-research'))
    await waitFor(async () => PaperRunResponse.parse((await api(target, 'GET', `/api/paper/runs/${run.id}`)).json).run.status === 'finished', 'the run to finish')
  })

  it('answer the trajectory pipeline.py status prints beside the run, and 409 when status fails', async () => {
    const target = await launch()
    await api(target, 'POST', '/api/paper/settings', { upstream: FIXTURE_UPSTREAM, runAgent: 'fake' })
    const { upload: id } = PaperUploadResponse.parse((await upload(target, '%PDF-1.4 the target\n')).json)
    const { run } = PaperRunResponse.parse((await api(target, 'POST', '/api/paper/runs', { target: { kind: 'upload', upload: id } })).json)

    const answered = PaperTrajectoryResponse.parse((await api(target, 'GET', `/api/paper/runs/${run.id}/trajectory`)).json)

    expect([answered.run.id, answered.trajectory.run, answered.trajectory.next.step, answered.trajectory.passes[0]?.cause]).toEqual([run.id, run.dir, 'done', 'start'])
    await writeFile(join(run.dir, 'status-fails'), '')
    expect((await api(target, 'GET', `/api/paper/runs/${run.id}/trajectory`)).json).toEqual({ error: { code: 'conflict', message: 'pipeline.py status exited 2: status: run.json is not valid JSON' } })
    expect((await api(target, 'GET', '/api/paper/runs/nope/trajectory')).status).toBe(404)
  })

  it('answer 404 when the plugin is off, and an unknown run with 404', async () => {
    const target = await launch()
    expect((await api(target, 'GET', '/api/paper/runs/nope')).json).toEqual({ error: { code: 'not-found', message: 'no paper run nope' } })

    await api(target, 'POST', '/api/plugins/paper-pipeline/disable')

    expect(await api(target, 'GET', '/api/paper/runs')).toEqual({ status: 404, json: { error: { code: 'not-found', message: 'the paper-pipeline plugin is not running' } } })
    expect((await api(target, 'GET', '/api/slots/rail.entry')).json).toEqual({ slot: 'rail.entry', entries: [] })
  })
})
