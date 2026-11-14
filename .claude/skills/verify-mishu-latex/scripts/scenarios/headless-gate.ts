import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hashPassword } from '../../../../../apps/server/src/auth/password.ts'
import { withOwnServer } from '../../../verify-mishu-web/scripts/plugins.ts'
import type { Scenario } from '../../../verify-mishu-web/scripts/scenario.ts'

const PASSWORD = 'verify latex gate 3'
const PDF = '%PDF-1.4\n% inside\n'

export const run: Scenario = async ({ run: info, check }) => {
  const root = join(info.scratch, 'gate')
  const project = join(root, 'project')
  const secret = join(root, 'secret')
  mkdirSync(join(project, 'sub'), { recursive: true })
  mkdirSync(secret, { recursive: true })
  writeFileSync(join(project, 'paper.pdf'), PDF)
  writeFileSync(join(project, 'main.tex'), '\\documentclass{article}\n')
  writeFileSync(join(secret, 'outside.pdf'), 'SECRET-PDF')
  writeFileSync(join(secret, 'outside.tex'), 'SECRET-TEX')
  symlinkSync(join(secret, 'outside.pdf'), join(project, 'leak.pdf'))
  symlinkSync(secret, join(project, 'linked'))
  const hash = await hashPassword(PASSWORD)

  await withOwnServer(info, 'gate', { env: { MISHU_HASHED_PASSWORD: hash }, readyPath: '/healthz' }, async (server) => {
    const get = (path: string, cookie?: string, headers: Record<string, string> = {}) => fetch(`${server.url}${path}`, { headers: { ...(cookie === undefined ? {} : { cookie }), ...headers } })
    const q = (id: string, route: string, path: string) => `/api/sessions/${id}/${route}?path=${encodeURIComponent(path)}`

    const login = await fetch(`${server.url}/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }) })
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
    const created = await fetch(`${server.url}/api/sessions`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'fake', cwd: project }) })
    const { id } = (await created.json()) as { id: string }
    check('signing in and starting a session in the project folder works', login.status === 200 && created.status === 201, { login: login.status, created: created.status })

    const routes = [q(id, 'pdf', 'paper.pdf'), q(id, 'pdfinfo', 'paper.pdf'), `/api/sessions/${id}/pdfs`, `${q(id, 'source', 'main.tex')}&line=1`, `/api/sessions/${id}/latex`, `/api/sessions/${id}/synctex?pdf=paper.pdf&page=1&x=1&y=1`, '/api/writing/settings']
    for (const route of routes) check(`without a session, ${new URL(route, 'http://x').pathname} answers 401`, (await get(route)).status === 401, route)
    const post = await fetch(`${server.url}/api/sessions/${id}/latex/build`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    check('without a session, a build request answers 401', post.status === 401)
    const unknownWithoutLogin = await get(q('no-such-session', 'pdf', join(project, 'paper.pdf')))
    check('without a session and without a real session id, an absolute path inside the folder is still 401', unknownWithoutLogin.status === 401)

    const served = await get(q(id, 'pdf', 'paper.pdf'), cookie)
    check('signed in, a PDF of the session folder is served with its bytes', served.status === 200 && (await served.text()) === PDF)
    const attacks = ['../secret/outside.pdf', 'sub/../../secret/outside.pdf', '%2e%2e/secret/outside.pdf', join(secret, 'outside.pdf'), '/etc/passwd.pdf', 'leak.pdf', 'linked/outside.pdf', 'linked/missing.pdf']
    for (const attack of attacks) {
      const response = await get(attack.startsWith('%') ? `/api/sessions/${id}/pdf?path=${attack}` : q(id, 'pdf', attack), cookie)
      const body = await response.text()
      check(`signed in, the PDF route refuses ${attack} with 403 and never the bytes`, response.status === 403 && !body.includes('SECRET'), { status: response.status })
      const info2 = await get(attack.startsWith('%') ? `/api/sessions/${id}/pdfinfo?path=${attack}` : q(id, 'pdfinfo', attack), cookie)
      check(`signed in, the PDF info route refuses ${attack}`, info2.status === 403, info2.status)
    }
    for (const attack of ['../secret/outside.tex', join(secret, 'outside.tex'), 'linked/outside.tex']) {
      const response = await get(`${q(id, 'source', attack)}&line=1`, cookie)
      check(`signed in, the source route refuses ${attack}`, response.status === 403 && !(await response.text()).includes('SECRET'), response.status)
    }
    for (const path of ['paper.pdf', join(project, 'paper.pdf'), '/etc/passwd']) {
      check(`with a session id that does not exist, ${path} answers 404`, (await get(q('no-such-session', 'pdf', path), cookie)).status === 404)
    }
    const build = await fetch(`${server.url}/api/sessions/${id}/latex/build`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ root: '../secret/outside.tex' }) })
    check('a build whose root is outside the folder is refused', build.status >= 400, build.status)
    const foreign = await get(q(id, 'pdf', 'paper.pdf'), cookie, { origin: 'https://evil.example' })
    check('a request from another origin is refused even with the cookie', foreign.status === 403, foreign.status)
  })
}
