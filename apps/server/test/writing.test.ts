import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { LatexState, PdfFile, PdfListResponse, SessionView, SourcePeek, WritingSettingsResponse } from '@mishu/protocol'
import { hashPassword } from '../src/auth/password.ts'
import type { MishuServer } from '../src/index.ts'
import { cookieOf, formBody, hostOf, raw } from './auth-helpers.ts'
import { api, removeDir, startServer, tempDir } from './helpers.ts'

const PASSWORD = 'correct horse battery'
const PDF = '%PDF-1.4\n% inside the session folder\n'
let dir = ''
let base = ''
let cwd = ''
let hash = ''
let server: MishuServer | undefined

beforeAll(async () => {
  hash = await hashPassword(PASSWORD)
})

beforeEach(async () => {
  dir = await tempDir()
  base = await realpath(await mkdtemp(join(tmpdir(), 'mishu-writing-routes-')))
  cwd = join(base, 'project')
  await mkdir(join(cwd, 'sub'), { recursive: true })
  await mkdir(join(base, 'secret'))
  await writeFile(join(cwd, 'paper.pdf'), PDF)
  await writeFile(join(cwd, 'sub', 'deep.pdf'), PDF)
  await writeFile(join(cwd, 'main.tex'), '\\documentclass{article}\n\\begin{document}\nhi\n\\end{document}\n')
  await writeFile(join(base, 'secret', 'outside.pdf'), 'SECRET')
  await writeFile(join(base, 'secret', 'outside.tex'), 'SECRET')
  await symlink(join(base, 'secret', 'outside.pdf'), join(cwd, 'leak.pdf'))
  await symlink(join(base, 'secret'), join(cwd, 'linked'))
})
afterEach(async () => {
  await server?.close()
  server = undefined
  await removeDir(dir)
  await rm(base, { recursive: true, force: true })
})

async function launch(extra: Parameters<typeof startServer>[1] = {}): Promise<MishuServer> {
  server = await startServer(dir, { env: { PATH: '', MISHU_DEV_FAKE_AGENT: '1', HOME: join(dir, 'home') }, ...extra })
  return server
}

async function session(target: MishuServer): Promise<string> {
  const { json } = await api(target, 'POST', '/api/sessions', { agent: 'fake', cwd })
  return SessionView.parse(json).id
}

const pdfPath = (id: string, path: string) => `/api/sessions/${id}/pdf?path=${encodeURIComponent(path)}`

describe('the PDF route serves only files inside the session folder', () => {
  it('serves a PDF of the folder with its bytes, as application/pdf, nosniff and not cached', async () => {
    const target = await launch()
    const id = await session(target)

    const response = await fetch(`${target.url}${pdfPath(id, 'sub/deep.pdf')}`)

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/pdf')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.text()).toBe(PDF)
  })

  it('refuses .., an absolute path, a symlink and a symlinked folder that lead outside, with 403 and never the bytes', async () => {
    const target = await launch()
    const id = await session(target)
    const outside = join(base, 'secret', 'outside.pdf')
    const attempts = ['../secret/outside.pdf', 'sub/../../secret/outside.pdf', '%2e%2e/secret/outside.pdf', outside, 'leak.pdf', 'linked/outside.pdf', 'linked/missing.pdf', '/etc/passwd.pdf']

    for (const attempt of attempts) {
      const response = await fetch(`${target.url}/api/sessions/${id}/pdf?path=${attempt.startsWith('%') ? attempt : encodeURIComponent(attempt)}`)
      const text = await response.text()
      expect({ attempt, status: response.status }).toEqual({ attempt, status: 403 })
      expect(text).not.toContain('SECRET')
    }
  })

  it('serves nothing for a session that does not exist, whatever the path', async () => {
    const target = await launch()

    for (const path of ['paper.pdf', '/etc/passwd', join(cwd, 'paper.pdf')]) {
      expect((await fetch(`${target.url}${pdfPath('no-such-session', path)}`)).status).toBe(404)
    }
  })

  it('serves only .pdf files, and a missing PDF is 404', async () => {
    const target = await launch()
    const id = await session(target)

    expect((await fetch(`${target.url}${pdfPath(id, 'main.tex')}`)).status).toBe(400)
    expect((await fetch(`${target.url}${pdfPath(id, 'missing.pdf')}`)).status).toBe(404)
    expect((await fetch(`${target.url}/api/sessions/${id}/pdf`)).status).toBe(400)
  })

  it('lists the PDFs of the folder and not the ones behind a symlink', async () => {
    const target = await launch()
    const id = await session(target)

    const { status, json } = await api(target, 'GET', `/api/sessions/${id}/pdfs`)

    expect(status).toBe(200)
    expect(PdfListResponse.parse(json).files.map((file) => file.path).sort()).toEqual(['paper.pdf', 'sub/deep.pdf'])
  })

  it('reports the size and modification time of one PDF, and refuses the same paths the file route refuses', async () => {
    const target = await launch()
    const id = await session(target)

    const { status, json } = await api(target, 'GET', `/api/sessions/${id}/pdfinfo?path=paper.pdf`)

    expect(status).toBe(200)
    expect(PdfFile.parse(json)).toMatchObject({ path: 'paper.pdf', size: PDF.length })
    expect((await api(target, 'GET', `/api/sessions/${id}/pdfinfo?path=${encodeURIComponent('../secret/outside.pdf')}`)).status).toBe(403)
    expect((await api(target, 'GET', `/api/sessions/${id}/pdfinfo?path=leak.pdf`)).status).toBe(403)
  })

  it('refuses source outside the folder, and shows the lines around one inside it', async () => {
    const target = await launch()
    const id = await session(target)

    expect((await api(target, 'GET', `/api/sessions/${id}/source?path=${encodeURIComponent('../secret/outside.tex')}&line=1`)).status).toBe(403)
    expect((await api(target, 'GET', `/api/sessions/${id}/source?path=linked/outside.tex&line=1`)).status).toBe(403)
    const { json } = await api(target, 'GET', `/api/sessions/${id}/source?path=main.tex&line=3`)
    expect(SourcePeek.parse(json)).toEqual({ path: 'main.tex', line: 3, first: 1, lines: ['\\documentclass{article}', '\\begin{document}', 'hi', '\\end{document}', ''] })
  })
})

describe('the LaTeX routes', () => {
  it('reports the project and, with no TeX on PATH, the install hint instead of a build', async () => {
    const target = await launch()
    const id = await session(target)

    const { json } = await api(target, 'GET', `/api/sessions/${id}/latex`)
    const state = LatexState.parse(json)
    const build = await api(target, 'POST', `/api/sessions/${id}/latex/build`, {})

    expect(state.project).toEqual({ roots: [{ path: 'main.tex', engine: null }], latexmkrc: false })
    expect(state.tools.available).toBe(false)
    expect(build.status).toBe(409)
  })

  it('keeps the writing settings across a restart and refuses a build folder that is a path', async () => {
    const first = await launch()
    const saved = await api(first, 'POST', '/api/writing/settings', { engine: 'xelatex', autoBuild: false, buildDir: 'out', synctex: false, math: false })
    const refused = await api(first, 'POST', '/api/writing/settings', { buildDir: '../escape' })
    await first.close()

    const second = await launch()
    const { json } = await api(second, 'GET', '/api/writing/settings')

    expect(saved.status).toBe(200)
    expect(refused.status).toBe(400)
    expect(WritingSettingsResponse.parse(json).settings).toEqual({ engine: 'xelatex', autoBuild: false, buildDir: 'out', synctex: false, math: false })
  })

  it('refuses a build whose root is outside the folder', async () => {
    const target = await launch()
    const id = await session(target)

    const refused = await api(target, 'POST', `/api/sessions/${id}/latex/build`, { root: '../secret/outside.tex' })

    expect(refused.status).toBeGreaterThanOrEqual(400)
  })
})

describe('a headless server with a password', () => {
  it('serves no file, list, source or build state to a request without a session, and serves the PDF after signing in', async () => {
    const target = await launch({ auth: { passwordHash: hash } })
    const host = { host: hostOf(target) }
    const login = formBody({ password: PASSWORD })
    const signedIn = await raw(target, '/login', { method: 'POST', headers: { ...host, ...login.headers }, body: login.body })
    const cookie = cookieOf(signedIn)
    const created = await raw(target, '/api/sessions', { method: 'POST', headers: { ...host, cookie, 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'fake', cwd }) })
    const id = SessionView.parse(JSON.parse(created.body)).id

    const anonymous = [pdfPath(id, 'paper.pdf'), `/api/sessions/${id}/pdfs`, `/api/sessions/${id}/source?path=main.tex&line=1`, `/api/sessions/${id}/latex`, '/api/writing/settings']
    for (const path of anonymous) expect({ path, status: (await raw(target, path, { headers: host })).status }).toEqual({ path, status: 401 })
    expect((await raw(target, `/api/sessions/${id}/latex/build`, { method: 'POST', headers: { ...host, 'content-type': 'application/json' }, body: '{}' })).status).toBe(401)
    const signed = await raw(target, pdfPath(id, 'paper.pdf'), { headers: { ...host, cookie } })
    const escape = await raw(target, pdfPath(id, '../secret/outside.pdf'), { headers: { ...host, cookie } })
    const foreign = await raw(target, pdfPath(id, 'paper.pdf'), { headers: { host: 'evil.example', cookie } })

    expect({ status: signed.status, body: signed.body }).toEqual({ status: 200, body: PDF })
    expect(escape.status).toBe(403)
    expect(escape.body).not.toContain('SECRET')
    expect([401, 403]).toContain(foreign.status)
    expect(foreign.body).not.toContain('inside the session folder')
  })

  it('refuses a cross-site Origin on a loopback server without a password', async () => {
    const target = await launch()
    const id = await session(target)

    const crossSite = await raw(target, pdfPath(id, 'paper.pdf'), { headers: { host: hostOf(target), origin: 'https://evil.example' } })
    const foreignHost = await raw(target, pdfPath(id, 'paper.pdf'), { headers: { host: 'evil.example' } })

    expect(crossSite.status).toBe(403)
    expect(foreignHost.status).toBe(403)
  })
})
