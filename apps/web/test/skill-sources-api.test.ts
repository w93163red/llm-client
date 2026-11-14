import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHttpApi } from '../src/api/client.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

const source = {
  name: 'paper-auto-research',
  url: 'git@github.com:ying-selab/paper-auto-research.git',
  branch: 'main',
  subfolder: 'skills',
  checkedOut: 'main',
  commit: 'c7577f8a21b94de0f35a6c1d82e47b09a3f5d612',
  status: 'behind',
  ahead: 0,
  behind: 2,
  lastFetchAt: '2026-11-13T10:00:00.000Z',
  error: null,
  syncing: false,
  skills: [{ name: 'paper-orchestra', linked: true, conflict: null }],
  skipped: [],
  requirements: [{ tool: 'latexmk', found: false, path: null, needs: ['paper-orchestra'] }],
}

function stubFetch(body: unknown) {
  const fetchStub = vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify(body), { status: 200 })))
  vi.stubGlobal('fetch', fetchStub)
  return fetchStub
}

const calls = (fetchStub: ReturnType<typeof stubFetch>) => fetchStub.mock.calls.map(([url, init]) => [url, init?.method, init?.body])

describe('skill source routes', () => {
  it('posts only the fields that were given when adding a source', async () => {
    const fetchStub = stubFetch({ source })
    const api = createHttpApi()
    await api.skillReview.addSource({ url: 'git@github.com:ying-selab/paper-auto-research.git' })
    await api.skillReview.addSource({ url: 'https://git.example.com/a.git', branch: 'dev', subfolder: 'agent-skills', name: 'a' })
    expect(calls(fetchStub)).toEqual([
      ['/api/skill-review/sources', 'POST', '{"url":"git@github.com:ying-selab/paper-auto-research.git"}'],
      ['/api/skill-review/sources', 'POST', '{"url":"https://git.example.com/a.git","branch":"dev","subfolder":"agent-skills","name":"a"}'],
    ])
  })

  it('returns the source row the server describes, requirements included', async () => {
    stubFetch({ source })
    const row = await createHttpApi().skillReview.addSource({ url: source.url })
    expect([row.status, row.behind, row.requirements]).toEqual(['behind', 2, [{ tool: 'latexmk', found: false, path: null, needs: ['paper-orchestra'] }]])
  })

  it('refuses a source whose status the page does not know', async () => {
    stubFetch({ source: { ...source, status: 'rebasing' } })
    await expect(createHttpApi().skillReview.addSource({ url: source.url })).rejects.toThrow()
  })

  it('syncs one source and all sources with POST, encoding the name', async () => {
    const one = stubFetch({ source })
    await createHttpApi().skillReview.syncSource('a b')
    expect(calls(one)).toEqual([['/api/skill-review/sources/a%20b/sync', 'POST', undefined]])
    const all = stubFetch({ sources: [source, { ...source, name: 'team-skills' }] })
    const rows = await createHttpApi().skillReview.syncSources()
    expect(calls(all)).toEqual([['/api/skill-review/sources/sync', 'POST', undefined]])
    expect(rows.map((row) => row.name)).toEqual(['paper-auto-research', 'team-skills'])
  })

  it('resets with the confirm flag the server demands', async () => {
    const fetchStub = stubFetch({ source: { ...source, status: 'current', behind: 0 } })
    const row = await createHttpApi().skillReview.resetSource('team skills')
    expect(calls(fetchStub)).toEqual([['/api/skill-review/sources/team%20skills/reset', 'POST', '{"confirm":true}']])
    expect(row.status).toBe('current')
  })

  it('removes a source with DELETE on its own route', async () => {
    const fetchStub = stubFetch({ removed: 'a b' })
    await createHttpApi().skillReview.removeSource('a b')
    expect(fetchStub).toHaveBeenCalledExactlyOnceWith('/api/skill-review/sources/a%20b', { method: 'DELETE' })
  })

  it('shows the text the server gives when a source is refused', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify({ error: { code: 'bad-request', message: 'a source named team already exists' } }), { status: 400 }))))
    await expect(createHttpApi().skillReview.addSource({ url: 'https://git.example.com/team.git' })).rejects.toMatchObject({ status: 400, message: 'a source named team already exists' })
  })
})
