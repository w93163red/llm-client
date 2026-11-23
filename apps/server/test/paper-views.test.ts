import { copyFile, mkdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PaperRunResponse, PaperTrajectoryResponse } from '@mishu/protocol'
import type { MishuServer } from '../src/index.ts'
import { api, removeDir, startServer, tempDir, waitFor } from './helpers.ts'

const PLUGIN_TEST = join(import.meta.dirname, '..', '..', '..', 'plugins', 'paper-pipeline', 'test')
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

async function startedRun() {
  const target = (server = await startServer(dir))
  await api(target, 'POST', '/api/paper/settings', { upstream: join(PLUGIN_TEST, 'fixtures', 'upstream'), runAgent: 'fake' })
  const uploaded = await fetch(`${target.url}/api/paper/uploads`, { method: 'POST', body: '%PDF-1.4 the target\n', headers: { 'content-type': 'application/pdf' } })
  const { upload } = (await uploaded.json()) as { upload: string }
  const created = await api(target, 'POST', '/api/paper/runs', { target: { kind: 'upload', upload } })
  const { run } = PaperRunResponse.parse(created.json)
  await waitFor(async () => PaperRunResponse.parse((await api(target, 'GET', `/api/paper/runs/${run.id}`)).json).run.status === 'finished', 'the run to finish')
  return { target, run }
}

describe('the trajectory of a run', () => {
  it('is what pipeline.py status printed, next to the run view', async () => {
    const { target, run } = await startedRun()
    await copyFile(join(PLUGIN_TEST, 'fixtures', 'status', 'finished.json'), join(run.dir, 'status.json'))

    const response = await api(target, 'GET', `/api/paper/runs/${run.id}/trajectory`)

    expect(response.status).toBe(200)
    const body = PaperTrajectoryResponse.parse(response.json)
    expect([body.run.id, body.run.status, body.trajectory.venue, body.trajectory.passes.map((pass) => pass.cause), body.trajectory.export?.paper]).toEqual([run.id, 'finished', 'iclr2025', ['start', 'ablation-refine'], 'pass-1/07-paper/paper/main.pdf'])
  })

  it('answers 409 with the reason when status prints something outside the contract, and 404 for an unknown run', async () => {
    const { target, run } = await startedRun()
    await writeFile(join(run.dir, 'status.json'), '{"contract": "research-pipeline/1"}')

    const bad = await api(target, 'GET', `/api/paper/runs/${run.id}/trajectory`)

    expect(bad.status).toBe(409)
    expect(JSON.stringify(bad.json)).toContain('outside research-pipeline/1')
    expect((await api(target, 'GET', '/api/paper/runs/nope/trajectory')).status).toBe(404)
  })
})

describe('the files of a run', () => {
  it('serves a text file and a PDF from the run folder, never as HTML', async () => {
    const { target, run } = await startedRun()
    await mkdir(join(run.dir, 'pass-0'), { recursive: true })
    await writeFile(join(run.dir, 'pass-0', 'critic.json'), '{"verdict":"refine"}')
    await writeFile(join(run.dir, 'page.html'), '<script>alert(1)</script>')
    await writeFile(join(run.dir, 'main.pdf'), '%PDF-1.4 paper')

    const text = await fetch(`${target.url}/api/paper/runs/${run.id}/file?path=pass-0/critic.json`)
    const html = await fetch(`${target.url}/api/paper/runs/${run.id}/file?path=page.html`)
    const pdf = await fetch(`${target.url}/api/paper/runs/${run.id}/file?path=main.pdf`)

    expect([text.status, text.headers.get('content-type'), await text.text()]).toEqual([200, 'text/plain; charset=utf-8', '{"verdict":"refine"}'])
    expect([html.headers.get('content-type'), html.headers.get('x-content-type-options')]).toEqual(['text/plain; charset=utf-8', 'nosniff'])
    expect([pdf.headers.get('content-type'), await pdf.text()]).toEqual(['application/pdf', '%PDF-1.4 paper'])
  })

  it('refuses a path outside the run folder, a link out of it, a folder and a missing file', async () => {
    const { target, run } = await startedRun()
    await writeFile(join(dir, 'secret.txt'), 'secret')
    await symlink(join(dir, 'secret.txt'), join(run.dir, 'link.txt'))
    const status = async (path: string) => (await fetch(`${target.url}/api/paper/runs/${run.id}/file?path=${encodeURIComponent(path)}`)).status

    expect(await Promise.all([status('../../../secret.txt'), status(join(dir, 'secret.txt')), status('link.txt'), status('target'), status('missing.txt'), status('')])).toEqual([403, 403, 403, 400, 404, 400])
  })
})
