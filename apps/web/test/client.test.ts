import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError, createHttpApi } from '../src/api/client.ts'
import { mockRequested } from '../src/api/index.ts'
import { eventStream, summary } from './fixtures.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

function stubFetch(body: unknown) {
  const fetchStub = vi.fn<typeof fetch>(() => Promise.resolve(new Response(body === null ? '' : JSON.stringify(body), { status: 200 })))
  vi.stubGlobal('fetch', fetchStub)
  return fetchStub
}

describe('http api', () => {
  it('posts a prompt to the session route as JSON', async () => {
    const fetchStub = stubFetch(null)
    await createHttpApi().prompt('s 1', 'hello')
    expect(fetchStub).toHaveBeenCalledExactlyOnceWith('/api/sessions/s%201/prompt', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"text":"hello"}',
    })
  })

  it('posts an A2UI action to the a2ui route of the session and returns the prompt response', async () => {
    const fetchStub = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{"ok":true}', { status: 202 })))
    vi.stubGlobal('fetch', fetchStub)
    const action = { name: 'order', surfaceId: 'form', sourceComponentId: 'send', context: { name: 'Ling' } }
    const response = await createHttpApi().a2uiAction('s 1', action)
    expect(response).toEqual({ ok: true })
    expect(fetchStub).toHaveBeenCalledExactlyOnceWith('/api/a2ui/sessions/s%201/actions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(action),
    })
  })

  it('adds the summary of an A2UI action to the body and keeps the action fields as they are', async () => {
    const fetchStub = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{"ok":true}', { status: 202 })))
    vi.stubGlobal('fetch', fetchStub)
    const action = { name: 'order', surfaceId: 'form', sourceComponentId: 'send', context: { name: 'Ling' } }
    const summary = { label: 'Send', fields: [{ label: 'Your name', value: 'Ling' }] }
    await createHttpApi().a2uiAction('s1', action, summary)
    expect(fetchStub).toHaveBeenCalledExactlyOnceWith('/api/a2ui/sessions/s1/actions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...action, summary }),
    })
  })

  it('adds deliver to the prompt body only to queue it, and sends the body as before for now or nothing', async () => {
    const fetchStub = stubFetch(null)
    const api = createHttpApi()
    await api.prompt('s1', 'later', undefined, 'queue')
    await api.prompt('s1', 'now', undefined, 'now')
    await api.prompt('s1', 'plain')
    const bodies = fetchStub.mock.calls.map(([, init]) => init?.body)
    expect(bodies).toEqual(['{"text":"later","deliver":"queue"}', '{"text":"now"}', '{"text":"plain"}'])
  })

  it('changes a queued message with a POST and removes one with a DELETE, both under the session and message ids', async () => {
    const fetchStub = stubFetch({ ok: true })
    await createHttpApi().editQueued('s 1', 'm/2', 'new text')
    await createHttpApi().removeQueued('s 1', 'm/2')
    expect(fetchStub.mock.calls[0]).toEqual(['/api/sessions/s%201/queue/m%2F2', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"text":"new text"}' }])
    expect(fetchStub.mock.calls[1]).toEqual(['/api/sessions/s%201/queue/m%2F2', { method: 'DELETE' }])
  })

  it('resumes a paused queue with a POST to the session', async () => {
    const fetchStub = stubFetch({ ok: true })
    await createHttpApi().resumeQueue('s 1')
    expect(fetchStub.mock.calls[0]).toEqual(['/api/sessions/s%201/resume-queue', { method: 'POST' }])
  })

  it('posts the images, PDFs and mentions of a prompt under their own keys, and only the ones it has', async () => {
    const fetchStub = stubFetch(null)
    const id = 'a'.repeat(64)
    await createHttpApi().prompt('s1', 'read @a.ts', { images: [], files: [{ id, name: 'paper.pdf' }], mentions: ['a.ts'] })
    expect(fetchStub.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ text: 'read @a.ts', files: [{ id, name: 'paper.pdf' }], mentions: ['a.ts'] }))
  })

  it('uploads a PDF under its own content type and reads the stored attachment back', async () => {
    const id = 'b'.repeat(64)
    const fetchStub = stubFetch({ id, mimeType: 'application/pdf', bytes: 8 })
    const blob = new Blob(['%PDF-1.7'], { type: 'application/pdf' })
    expect(await createHttpApi().uploadAttachment(blob)).toEqual({ id, mimeType: 'application/pdf', bytes: 8 })
    expect(fetchStub).toHaveBeenCalledExactlyOnceWith('/api/attachments', { method: 'POST', headers: { 'content-type': 'application/pdf' }, body: blob })
  })

  it('asks the file route for a folder and a query, and the command route for an agent', async () => {
    const files = stubFetch({ files: ['src/a.ts'], truncated: false })
    expect(await createHttpApi().listFiles('/work/my app', 'a&b')).toEqual({ files: ['src/a.ts'], truncated: false })
    expect(files.mock.calls[0]?.[0]).toBe('/api/files?cwd=%2Fwork%2Fmy+app&q=a%26b')
    const commands = stubFetch({ commands: [{ name: 'review', description: 'Review', hint: 'a file' }] })
    expect(await createHttpApi().agentCommands('pi')).toEqual([{ name: 'review', description: 'Review', hint: 'a file' }])
    expect(commands.mock.calls[0]?.[0]).toBe('/api/agents/pi/commands')
  })

  it('asks the model route for an agent and reads a null option as no model', async () => {
    const option = { id: 'model', name: 'Model', category: 'model', source: 'config-option', type: 'select', currentValue: 'a', options: [{ value: 'a', name: 'A' }] }
    const listed = stubFetch({ option })
    expect(await createHttpApi().agentModel('pi')).toEqual(option)
    expect(listed.mock.calls[0]?.[0]).toBe('/api/agents/pi/model')
    stubFetch({ option: null })
    expect(await createHttpApi().agentModel('pi')).toBeNull()
  })

  it('requests Codex skills for the selected folder or the default scope', async () => {
    const skills = [{ name: 'pstack:poteto-mode', description: 'A skill' }]
    const request = stubFetch({ skills })
    const api = createHttpApi()
    expect(await api.codexSkills()).toEqual(skills)
    expect(await api.codexSkills('/a & b')).toEqual(skills)
    expect(request.mock.calls.map(([url]) => url)).toEqual(['/api/agents/codex/skills', '/api/agents/codex/skills?cwd=%2Fa+%26+b'])
  })

  it('deletes a session with DELETE on its own route, and reports the 409 text of the server', async () => {
    const fetchStub = stubFetch(null)
    await createHttpApi().deleteSession('s 1')
    expect(fetchStub).toHaveBeenCalledExactlyOnceWith('/api/sessions/s%201', { method: 'DELETE' })
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify({ error: { code: 'conflict', message: 'stop the session before deleting it' } }), { status: 409 }))))
    await expect(createHttpApi().deleteSession('s1')).rejects.toMatchObject({ status: 409, code: 'conflict', message: 'stop the session before deleting it' })
  })

  it('posts the permission answer with requestId and kind', async () => {
    const fetchStub = stubFetch(null)
    await createHttpApi().answerPermission('s1', { requestId: 'perm-1', kind: 'allow_once' })
    expect(fetchStub.mock.calls[0]?.[0]).toBe('/api/sessions/s1/permission')
    expect(fetchStub.mock.calls[0]?.[1]?.body).toBe('{"requestId":"perm-1","kind":"allow_once"}')
  })

  it('posts the install request for the agent and returns the refreshed list', async () => {
    const info = { id: 'codex', command: 'node', args: [], envDropPatterns: [], strictMode: { via: 'agent-config' }, installed: false, install: { state: 'installing', progress: 'x' } }
    const fetchStub = stubFetch({ agents: [info] })
    expect(await createHttpApi().installAgent('codex')).toEqual([info])
    expect(fetchStub.mock.calls[0]?.[0]).toBe('/api/agents/codex/install')
    expect(fetchStub.mock.calls[0]?.[1]?.method).toBe('POST')
  })

  it('rejects when the server answers with an error status', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('', { status: 500 }))))
    await expect(createHttpApi().cancel('s1')).rejects.toThrow('POST /api/sessions/s1/cancel failed with 500')
  })

  it('surfaces the server error code and message from the ApiError body', async () => {
    const body = { error: { code: 'agent-unavailable', message: 'codex is not installed' } }
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status: 502 }))))
    const failure = await createHttpApi().createSession({ agent: 'codex', cwd: '/work' }).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(ApiRequestError)
    expect(failure).toMatchObject({ message: 'codex is not installed', status: 502, code: 'agent-unavailable' })
  })

  it('reads sessions, agents and slot entries out of their response envelopes', async () => {
    const view = summary('s1', 'Hello', 'running', { runningAgo: 5 })
    stubFetch({ sessions: [view] })
    expect(await createHttpApi().listSessions()).toEqual([view])

    const agent = { id: 'fake', command: 'node', args: [], envDropPatterns: [], strictMode: { via: 'agent-config' }, installed: true }
    stubFetch({ agents: [agent] })
    expect(await createHttpApi().listAgents()).toEqual([agent])

    const entry = { plugin: 'core', id: 'shells', order: 0, payload: { label: 'Shells' } }
    stubFetch({ slot: 'panel.tab', entries: [entry] })
    expect(await createHttpApi().slot('panel.tab')).toEqual([entry])
  })

  it('rejects a session list that does not match the contract', async () => {
    stubFetch({ sessions: [{ id: 's1' }] })
    await expect(createHttpApi().listSessions()).rejects.toThrow()
  })
})

class FakeEventSource {
  static readonly CLOSED = 2
  readonly CLOSED = 2
  static last: FakeEventSource | null = null
  readyState = 1
  closed = false
  readonly listeners = new Map<string, ((event: MessageEvent<string>) => void)[]>()

  readonly url: string

  constructor(url: string) {
    this.url = url
    FakeEventSource.last = this
  }

  addEventListener(name: string, listener: (event: MessageEvent<string>) => void) {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener])
  }

  emit(name: string, data = '', lastEventId = '') {
    for (const listener of this.listeners.get(name) ?? []) listener(new MessageEvent(name, { data, lastEventId }))
  }

  close() {
    this.closed = true
  }
}

describe('event stream', () => {
  function open(after?: string) {
    vi.stubGlobal('EventSource', FakeEventSource)
    const seen: string[] = []
    const stop = createHttpApi().openEvents('s1', {
      onEvent: (event) => seen.push(`event:${event.kind}:${String(event.seq)}`),
      onReset: () => seen.push('reset'),
      onSynced: () => seen.push('synced'),
      onCursor: (cursor) => seen.push(`cursor:${cursor}`),
      onProblem: (message) => seen.push(`problem:${message}`),
    }, after)
    const source = FakeEventSource.last
    if (source === null) throw new Error('no stream was opened')
    return { seen, stop, source }
  }

  it('connects to the events route and delivers parsed events, reset and synced in order', () => {
    const { seen, source } = open()
    const next = eventStream()
    expect(source.url).toBe('/api/sessions/s1/events')
    source.emit('message', JSON.stringify(next({ kind: 'user', id: 'u1', text: 'hi', images: [] })))
    source.emit('synced')
    source.emit('reset')
    expect(seen).toEqual(['event:user:0', 'synced', 'reset'])
  })

  it('reports the id of each event as the cursor, after the event', () => {
    const { seen, source } = open()
    const next = eventStream()
    source.emit('message', JSON.stringify(next({ kind: 'user', id: 'u1', text: 'hi', images: [] })), 'a1b2c3d4.0')
    expect(seen).toEqual(['event:user:0', 'cursor:a1b2c3d4.0'])
  })

  it('opens the stream after a cursor when given one', () => {
    expect(open('a1b2c3d4.7').source.url).toBe('/api/sessions/s1/events?after=a1b2c3d4.7')
  })

  it('reports an event it cannot parse instead of delivering it', () => {
    const { seen, source } = open()
    source.emit('message', JSON.stringify({ kind: 'nope', seq: 0 }))
    expect(seen).toEqual(['problem:The server sent an event this client does not understand.'])
  })

  it('closes the underlying stream when stopped', () => {
    const { stop, source } = open()
    stop()
    expect(source.closed).toBe(true)
  })
})

describe('plugin state stream', () => {
  function watch() {
    vi.stubGlobal('EventSource', FakeEventSource)
    vi.stubGlobal('window', new EventTarget())
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }))
    const seen: string[] = []
    const stop = createHttpApi().plugins.watch({
      onState: (state) => seen.push(`state:${state.plugins.map((p) => p.name).join()}:${String(state.safeMode)}`),
      onProblem: (message) => seen.push(`problem:${message}`),
    })
    const source = FakeEventSource.last
    if (source === null) throw new Error('no stream was opened')
    return { seen, stop, source }
  }
  const state = { plugins: [{ name: 'a', source: 'builtin', essential: false, state: 'active', provides: [], injects: [], dependents: [], hungAttempts: 0 }], safeMode: false, warnings: [], server: { id: 'boot-1', restart: 'shell' } }

  it('opens the one app stream and delivers each plugins frame, including the one after a reconnect', () => {
    const { seen, source } = watch()
    expect(source.url).toBe('/api/events')
    source.emit('plugins', JSON.stringify(state))
    source.emit('error')
    source.emit('plugins', JSON.stringify({ ...state, safeMode: true }))
    expect(seen).toEqual(['state:a:false', 'problem:Mishu could not reach the server. Showing the last data.', 'state:a:true'])
  })

  it('reports a frame it cannot parse and closes the stream when stopped', () => {
    const { seen, stop, source } = watch()
    source.emit('plugins', JSON.stringify({ plugins: 'no' }))
    stop()
    expect(seen).toEqual(['problem:The server sent data this client does not understand.'])
    expect(source.closed).toBe(true)
  })
})

describe('skill-review adoption routes', () => {
  const row = { name: 'paper-writing', owner: 'user', autoUpdate: false, lastChange: null, blockedIn: [], unreadableIn: [], adoptedFrom: '/z/paper-writing', ownerFrom: 'mishu', source: null }
  const snapshot = (id: string, reason: string) => ({ skill: 'paper-writing', id, at: '2026-11-13T10:00:00.000Z', session: null, reason, files: 3 })

  it('posts the folder, and the name only when one is given', async () => {
    const fetchStub = stubFetch({ skill: row })
    const api = createHttpApi()
    await api.skillReview.adopt('/z/paper-writing')
    await api.skillReview.adopt('/z/paper-writing', 'prose')
    expect(fetchStub.mock.calls.map(([url, init]) => [url, init?.method, init?.body])).toEqual([
      ['/api/skill-review/adopt', 'POST', '{"path":"/z/paper-writing"}'],
      ['/api/skill-review/adopt', 'POST', '{"path":"/z/paper-writing","name":"prose"}'],
    ])
  })

  it('returns the row the server describes, and refuses an answer with no adoptedFrom', async () => {
    stubFetch({ skill: row })
    expect(await createHttpApi().skillReview.adopt('/z/paper-writing')).toEqual(row)
    stubFetch({ skill: { ...row, adoptedFrom: undefined } })
    await expect(createHttpApi().skillReview.adopt('/z/paper-writing')).rejects.toThrow()
  })

  it('stops using a skill with DELETE on its own route', async () => {
    const fetchStub = stubFetch({ released: 'a b' })
    await createHttpApi().skillReview.release('a b')
    expect(fetchStub).toHaveBeenCalledExactlyOnceWith('/api/skill-review/adopted/a%20b', { method: 'DELETE' })
  })

  it('posts the restore and returns both copies', async () => {
    const fetchStub = stubFetch({ restored: snapshot('20261113T100000000Z', 'review'), backup: snapshot('20261113T110000000Z', 'before-restore') })
    const result = await createHttpApi().skillReview.restore('paper-writing', '20261113T100000000Z')
    expect(fetchStub.mock.calls[0]?.[0]).toBe('/api/skill-review/snapshots/restore')
    expect(fetchStub.mock.calls[0]?.[1]?.body).toBe('{"skill":"paper-writing","id":"20261113T100000000Z"}')
    expect([result.restored.id, result.backup.reason]).toEqual(['20261113T100000000Z', 'before-restore'])
  })
})

describe('plugin and skill-review state share one stream', () => {
  it('opens /api/events once for both topics and keeps it open until the last watcher stops', () => {
    vi.stubGlobal('EventSource', FakeEventSource)
    vi.stubGlobal('window', new EventTarget())
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }))
    const api = createHttpApi()
    const plugins: string[] = []
    const reviews: string[] = []
    const stopPlugins = api.plugins.watch({ onState: (state) => plugins.push(state.server.id), onProblem: () => undefined })
    const source = FakeEventSource.last
    const stopReviews = api.skillReview.watch({ onState: (frame) => reviews.push(frame === null ? 'null' : String(frame.skills.length)), onProblem: () => undefined })
    expect(FakeEventSource.last).toBe(source)
    source?.emit('plugins', JSON.stringify({ plugins: [], safeMode: false, warnings: [], server: { id: 'boot-1', restart: 'manual' } }))
    source?.emit('skill-review', 'null')
    expect([plugins, reviews]).toEqual([['boot-1'], ['null']])
    stopPlugins()
    expect(source?.closed).toBe(false)
    stopReviews()
    expect(source?.closed).toBe(true)
  })

  it('posts the restart to the shell, not to the server', async () => {
    const fetchStub = stubFetch({ ok: true })
    await createHttpApi().plugins.restartServer(true)
    expect(fetchStub).toHaveBeenCalledExactlyOnceWith('/__mishu/restart', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"safeMode":true}' })
  })
})

describe('mockRequested', () => {
  it('is on for ?mock=1 or VITE_MOCK=1 and off otherwise', () => {
    expect([mockRequested('?mock=1', undefined), mockRequested('', '1'), mockRequested('?mock=0', undefined), mockRequested('', undefined)]).toEqual([
      true,
      true,
      false,
      false,
    ])
  })
})
