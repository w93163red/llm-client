import { lstat, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeUpstream, skillFile } from '../../../plugins/skill-review/test/git-fixture.ts'
import type { Upstream } from '../../../plugins/skill-review/test/git-fixture.ts'
import type { MishuServer } from '../src/index.ts'
import { api, readFrames, removeDir, startServer, tempDir } from './helpers.ts'

let dir = ''
let server: MishuServer
let upstream: Upstream

beforeEach(async () => {
  dir = await tempDir()
  server = await startServer(dir)
  upstream = await makeUpstream(join(dir, 'remote'), {
    'skills/paper-orchestra/SKILL.md': skillFile('paper-orchestra', 'Orchestra v1.'),
    'skills/scholar-peer/SKILL.md': skillFile('scholar-peer', 'Peer v1.'),
  })
})
afterEach(async () => {
  await server.close()
  await removeDir(dir)
})

const sourcesOf = async () => (await api(server, 'GET', '/api/skill-review/sources')).json as { sources: { name: string; commit: string; status: string; skills: { name: string; linked: boolean }[] }[] }

describe('skill source routes', () => {
  it('starts with no sources', async () => {
    expect(await sourcesOf()).toEqual({ sources: [] })
  })

  it('adds a source, lists it, and links its skills into the library', async () => {
    const added = await api(server, 'POST', '/api/skill-review/sources', { url: upstream.bare, name: 'paper-auto-research' })

    expect(added.status).toBe(200)
    expect(added.json).toMatchObject({
      source: { name: 'paper-auto-research', url: upstream.bare, branch: null, subfolder: 'skills', status: 'current', skills: [{ name: 'paper-orchestra', linked: true }, { name: 'scholar-peer', linked: true }] },
    })
    expect((await readdir(join(dir, 'skills'))).sort()).toEqual(['paper-orchestra', 'scholar-peer'])
    const skills = (await api(server, 'GET', '/api/skill-review/skills')).json
    expect(skills).toMatchObject({ skills: [{ name: 'paper-orchestra', ownerFrom: 'source', source: 'paper-auto-research', autoUpdate: false }, { name: 'scholar-peer', ownerFrom: 'source' }] })
  })

  it('answers 400 for a URL that carries a token, a duplicate name and a repository that cannot be cloned', async () => {
    const token = await api(server, 'POST', '/api/skill-review/sources', { url: 'https://ghp_secret@github.com/a/b.git' })
    expect(token.status).toBe(400)
    expect(token.json).toMatchObject({ error: { code: 'bad-request', message: expect.stringContaining('Leave the password or token out') as string } })

    await api(server, 'POST', '/api/skill-review/sources', { url: upstream.bare, name: 'one' })
    expect((await api(server, 'POST', '/api/skill-review/sources', { url: upstream.bare, name: 'one' })).status).toBe(400)
    const missing = await api(server, 'POST', '/api/skill-review/sources', { url: join(dir, 'no-such.git'), name: 'two' })
    expect(missing.status).toBe(400)
    expect(missing.json).toMatchObject({ error: { message: expect.stringContaining('could not clone') as string } })
    expect((await sourcesOf()).sources.map((s) => s.name)).toEqual(['one'])
  })

  it('syncs one source and all sources, and the frame of /api/events carries them', async () => {
    await api(server, 'POST', '/api/skill-review/sources', { url: upstream.bare, name: 'one' })
    const head = await upstream.commit({ 'skills/scholar-peer/SKILL.md': skillFile('scholar-peer', 'Peer v2.') })

    const synced = await api(server, 'POST', '/api/skill-review/sources/one/sync')
    expect(synced.json).toMatchObject({ source: { name: 'one', commit: head, status: 'current' } })
    expect(await readFile(join(dir, 'skills', 'scholar-peer', 'SKILL.md'), 'utf8')).toBe(skillFile('scholar-peer', 'Peer v2.'))

    const all = await api(server, 'POST', '/api/skill-review/sources/sync')
    expect(all.json).toMatchObject({ sources: [{ name: 'one', commit: head }] })
    expect((await api(server, 'POST', '/api/skill-review/sources/nope/sync')).status).toBe(404)

    const seen = await readFrames(server, '/api/events', (all) => all.some((f) => f.event === 'skill-review'))
    const frame = JSON.parse(seen.find((f) => f.event === 'skill-review')?.data ?? 'null') as { sources: { name: string; commit: string }[] }
    expect(frame.sources).toMatchObject([{ name: 'one', commit: head }])
  })

  it('resets only when the request says confirm, and then returns the clone to the remote', async () => {
    await api(server, 'POST', '/api/skill-review/sources', { url: upstream.bare, name: 'one' })
    const clone = join(dir, 'skill-sources', 'one', 'skills', 'scholar-peer', 'SKILL.md')
    await writeFile(clone, 'my edit\n')
    expect((await sourcesOf()).sources[0]?.status).toBe('dirty')

    expect((await api(server, 'POST', '/api/skill-review/sources/one/reset', {})).status).toBe(400)
    expect(await readFile(clone, 'utf8')).toBe('my edit\n')
    const reset = await api(server, 'POST', '/api/skill-review/sources/one/reset', { confirm: true })

    expect(reset.json).toMatchObject({ source: { status: 'current' } })
    expect(await readFile(clone, 'utf8')).toBe(skillFile('scholar-peer', 'Peer v1.'))
  })

  it('removes a source with its links and clone', async () => {
    await api(server, 'POST', '/api/skill-review/sources', { url: upstream.bare, name: 'one' })

    const removed = await api(server, 'DELETE', '/api/skill-review/sources/one')

    expect(removed.json).toEqual({ removed: 'one' })
    expect(await readdir(join(dir, 'skills'))).toEqual([])
    expect(await lstat(join(dir, 'skill-sources', 'one')).catch(() => null)).toBeNull()
    expect((await api(server, 'DELETE', '/api/skill-review/sources/one')).status).toBe(404)
  })
})
