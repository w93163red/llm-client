import { request } from 'node:http'
import { chmod, mkdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FolderListing } from '@mishu/protocol'
import type { MishuServer } from '../src/index.ts'
import { api, removeDir, startServer, tempDir } from './helpers.ts'

let dir = ''
let home = ''
let server: MishuServer
const withHidden = (path: string) => `/api/folders?path=${encodeURIComponent(path)}&hidden=1`
const listing = (path: string) => `/api/folders?path=${encodeURIComponent(path)}`

beforeEach(async () => {
  dir = await tempDir()
  home = join(dir, 'home')
  await mkdir(join(home, 'work', 'Beta'), { recursive: true })
  await mkdir(join(home, 'work', 'alpha'), { recursive: true })
  await mkdir(join(home, 'work', 'item10'))
  await mkdir(join(home, 'work', 'item9'))
  await mkdir(join(home, 'work', '.git'))
  await writeFile(join(home, 'work', 'notes.txt'), 'secret contents')
  await symlink(join(home, 'work', 'alpha'), join(home, 'work', 'linked-folder'))
  await symlink(join(home, 'work', 'notes.txt'), join(home, 'work', 'linked-file'))
  await symlink(join(home, 'work', 'gone'), join(home, 'work', 'dangling'))
  server = await startServer(dir)
})
afterEach(async () => {
  await chmod(join(home, 'work', 'item9'), 0o755)
  await server.close()
  await removeDir(dir)
})

describe('GET /api/folders', () => {
  it('lists only folder names, sorted, with hidden ones left out', async () => {
    const { status, json } = await api(server, 'GET', listing(join(home, 'work')))
    expect(status).toBe(200)
    expect(FolderListing.parse(json)).toEqual({
      path: join(home, 'work'),
      parent: home,
      home,
      folders: ['alpha', 'Beta', 'item9', 'item10', 'linked-folder'],
      truncated: false,
    })
  })

  it('shows hidden folders when asked', async () => {
    const { json } = await api(server, 'GET', withHidden(join(home, 'work')))
    expect(FolderListing.parse(json).folders).toEqual(['.git', 'alpha', 'Beta', 'item9', 'item10', 'linked-folder'])
  })

  it('starts at the home folder when no path is given', async () => {
    const { json } = await api(server, 'GET', '/api/folders')
    expect(FolderListing.parse(json)).toEqual({ path: home, parent: dir, home, folders: ['work'], truncated: false })
  })

  it('has no parent at the root of the disk', async () => {
    const { json } = await api(server, 'GET', listing('/'))
    expect(FolderListing.parse(json).parent).toBeNull()
  })

  it('collapses dot segments in the requested path', async () => {
    const { json } = await api(server, 'GET', listing(`${home}/work/alpha/../Beta`))
    expect(FolderListing.parse(json).path).toBe(join(home, 'work', 'Beta'))
  })

  it('answers a path that is not a folder with not-found, and never shows the file', async () => {
    const file = await api(server, 'GET', listing(join(home, 'work', 'notes.txt')))
    expect(file).toEqual({ status: 404, json: { error: { code: 'not-found', message: `${join(home, 'work', 'notes.txt')} is not a folder` } } })
    expect(JSON.stringify(file.json)).not.toContain('secret contents')
    expect((await api(server, 'GET', listing(join(home, 'nothing')))).status).toBe(404)
  })

  it('refuses a relative path', async () => {
    expect(await api(server, 'GET', '/api/folders?path=work')).toEqual({ status: 400, json: { error: { code: 'bad-request', message: 'path must be an absolute path' } } })
  })

  it('answers a folder it may not read with forbidden', async () => {
    await chmod(join(home, 'work', 'item9'), 0o000)
    const { status, json } = await api(server, 'GET', listing(join(home, 'work', 'item9')))
    expect(status).toBe(403)
    expect(json).toEqual({ error: { code: 'forbidden', message: `Mishu is not allowed to read ${join(home, 'work', 'item9')}` } })
  })
})

describe('the loopback guard on folders', () => {
  function raw(headers: Record<string, string>): Promise<number> {
    const { port } = new URL(server.url)
    return new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: Number(port), method: 'GET', path: '/api/folders', headers }, (res) => {
        res.resume()
        resolve(res.statusCode ?? 0)
      })
      req.on('error', reject)
      req.end()
    })
  }

  it('refuses a request whose Host or Origin is not loopback', async () => {
    const { port } = new URL(server.url)
    const local = `127.0.0.1:${port}`
    expect(await raw({ host: local })).toBe(200)
    expect(await raw({ host: local, origin: `http://127.0.0.1:${port}` })).toBe(200)
    expect(await raw({ host: local, origin: `http://localhost:${port}` })).toBe(403)
    expect(await raw({ host: `evil.example:${port}` })).toBe(403)
    expect(await raw({ host: `192.168.1.20:${port}` })).toBe(403)
    expect(await raw({ host: local, origin: 'http://evil.example' })).toBe(403)
    expect(await raw({ host: local, origin: 'null' })).toBe(403)
  })
})
