import { appendFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Session } from '@mishu/protocol'
import { SessionStore } from '../src/store.ts'

let dir = ''
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mishu-store-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const session = (id: string): Session =>
  Session.parse({
    id,
    agent: 'fake',
    owner: 'ling',
    cwd: '/work',
    extraDirs: [],
    appMode: 'default',
    config: {},
    title: `Session ${id}`,
    titleLocked: false,
    started: false,
    unseen: false,
    unsent: [],
    gone: false,
    archivedAt: null,
    createdAt: '2026-11-10T22:41:00.000Z',
    updatedAt: '2026-11-10T22:41:00.000Z',
  })

describe('SessionStore', () => {
  it('lists sessions and replays events after a restart, with the original seq numbers', async () => {
    const first = await SessionStore.open({ dir })
    first.save(session('a'))
    first.save(session('b'))
    first.append('a', [{ kind: 'user', id: 'u1', text: 'hi', images: [] }], '2026-11-10T22:42:00.000Z')
    first.append(
      'a',
      [
        { kind: 'assistant', messageId: 'm1', text: 'hello' },
        { kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } },
      ],
      '2026-11-10T22:42:01.000Z',
    )
    await first.flush()

    const second = await SessionStore.open({ dir })

    expect(second.list().map((s) => s.id).sort()).toEqual(['a', 'b'])
    expect(second.events('a').map((e) => `${String(e.seq)}:${e.kind}`)).toEqual(['1:user', '2:assistant', '3:status'])
    expect(second.events('b')).toEqual([])
    expect(second.lastSeq('a')).toBe(3)
    second.append('a', [{ kind: 'title', text: 'T' }], '2026-11-10T22:43:00.000Z')
    expect(second.lastSeq('a')).toBe(4)
  })

  it('forgets a removed session, its events and its files across a restart', async () => {
    const first = await SessionStore.open({ dir })
    first.save(session('a'))
    first.save(session('b'))
    first.append('a', [{ kind: 'user', id: 'u1', text: 'hi', images: [] }], '2026-11-10T22:42:00.000Z')

    first.remove('a')
    await first.flush()

    expect(first.get('a')).toBeUndefined()
    expect(first.events('a')).toEqual([])
    expect((await SessionStore.open({ dir })).list().map((s) => s.id)).toEqual(['b'])
    expect((await readdir(join(dir, 'sessions'))).sort()).toEqual(['b.json'])
  })

  it('reloads a tool.start whose rawInput was undefined when it was written', async () => {
    const problems: string[] = []
    const first = await SessionStore.open({ dir })
    first.save(session('a'))
    first.append(
      'a',
      [
        { kind: 'tool.start', toolCallId: 't1', title: 'Never finishes', toolKind: 'execute', rawInput: undefined },
        { kind: 'tool.end', toolCallId: 't1', ok: false, output: '', fullOutputLength: 0, durationMs: 5 },
      ],
      '2026-11-10T22:42:00.000Z',
    )
    await first.flush()

    const second = await SessionStore.open({ dir, onProblem: (m) => problems.push(m) })

    expect(problems).toEqual([])
    expect(second.get('a')?.id).toBe('a')
    expect(second.events('a').map((e) => `${String(e.seq)}:${e.kind}`)).toEqual(['1:tool.start', '2:tool.end'])
  })

  it('persists a changed session record', async () => {
    const first = await SessionStore.open({ dir })
    first.save(session('a'))
    first.save({ ...session('a'), title: 'Renamed' })
    await first.flush()
    expect((await SessionStore.open({ dir })).get('a')?.title).toBe('Renamed')
  })

  it('writes one JSON line per event', async () => {
    const store = await SessionStore.open({ dir })
    store.save(session('a'))
    store.append('a', [{ kind: 'title', text: 'T' }], '2026-11-10T22:42:00.000Z')
    await store.flush()
    expect(await readFile(join(dir, 'sessions', 'a.events.jsonl'), 'utf8')).toBe(
      '{"seq":1,"ts":"2026-11-10T22:42:00.000Z","kind":"title","text":"T"}\n',
    )
  })

  it('ignores a cut-off last line but reports a corrupt line in the middle', async () => {
    const problems: string[] = []
    const store = await SessionStore.open({ dir, onProblem: (m) => problems.push(m) })
    store.save(session('a'))
    store.save(session('b'))
    store.append('a', [{ kind: 'title', text: 'T' }], '2026-11-10T22:42:00.000Z')
    store.append('b', [{ kind: 'title', text: 'T' }], '2026-11-10T22:42:00.000Z')
    await store.flush()
    await appendFile(join(dir, 'sessions', 'a.events.jsonl'), '{"kind":"title","te')
    await writeFile(join(dir, 'sessions', 'b.events.jsonl'), 'garbage\n{"kind":"title","text":"T","seq":2,"ts":"2026-11-10T22:42:00.000Z"}\n')

    const reopened = await SessionStore.open({ dir, onProblem: (m) => problems.push(m) })

    expect(reopened.events('a').length).toBe(1)
    expect(reopened.get('b')).toBeUndefined()
    expect(problems).toEqual([`skipped ${join(dir, 'sessions', 'b.json')}: ${join(dir, 'sessions', 'b.events.jsonl')}:1 is not valid JSON`])
  })

  it('keeps the session when an event is appended after a crash tore the last line', async () => {
    const eventsPath = join(dir, 'sessions', 'a.events.jsonl')
    const first = await SessionStore.open({ dir })
    first.save(session('a'))
    first.append('a', [{ kind: 'title', text: 'one' }], '2026-11-10T22:42:00.000Z')
    await first.flush()
    await appendFile(eventsPath, '{"seq":2,"ts":"2026-11-10T22:42:01.000Z","kind":"title","te')

    const second = await SessionStore.open({ dir })
    second.append('a', [{ kind: 'title', text: 'two' }], '2026-11-10T22:42:02.000Z')
    await second.flush()
    const problems: string[] = []
    const third = await SessionStore.open({ dir, onProblem: (m) => problems.push(m) })

    expect(problems).toEqual([])
    expect(third.events('a').map((event) => (event.kind === 'title' ? [event.seq, event.text] : []))).toEqual([[1, 'one'], [2, 'two']])
    expect((await readFile(eventsPath, 'utf8')).split('\n')).toHaveLength(3)
  })

  it('drops a last line that is valid JSON but has no newline, because its write did not finish', async () => {
    const eventsPath = join(dir, 'sessions', 'a.events.jsonl')
    const first = await SessionStore.open({ dir })
    first.save(session('a'))
    first.append('a', [{ kind: 'title', text: 'one' }], '2026-11-10T22:42:00.000Z')
    await first.flush()
    await appendFile(eventsPath, '{"seq":2,"ts":"2026-11-10T22:42:01.000Z","kind":"title","text":"cut"}')

    const second = await SessionStore.open({ dir })
    second.append('a', [{ kind: 'title', text: 'two' }], '2026-11-10T22:42:02.000Z')
    await second.flush()

    const third = await SessionStore.open({ dir })
    expect(third.events('a').map((event) => (event.kind === 'title' ? [event.seq, event.text] : []))).toEqual([[1, 'one'], [2, 'two']])
  })

  it('skips a session file that fails validation', async () => {
    const problems: string[] = []
    const store = await SessionStore.open({ dir })
    store.save(session('a'))
    await store.flush()
    await writeFile(join(dir, 'sessions', 'bad.json'), '{"id":"bad"}')
    const reopened = await SessionStore.open({ dir, onProblem: (m) => problems.push(m) })
    expect(reopened.list().map((s) => s.id)).toEqual(['a'])
    expect(problems.length).toBe(1)
  })

  it('refuses a session file in the old shape and names the file', async () => {
    const path = join(dir, 'sessions', 'old.json')
    await mkdir(join(dir, 'sessions'), { recursive: true })
    await writeFile(
      path,
      JSON.stringify({
        id: 'old',
        agent: 'fake',
        owner: 'ling',
        cwd: '/work',
        extraDirs: [],
        appMode: 'default',
        config: {},
        title: 'old',
        titleLocked: false,
        firstMessageSent: true,
        unsent: [],
        gone: false,
        finishedAt: '2026-11-10T22:42:00.000Z',
        seenAt: '2026-11-10T22:42:00.000Z',
        archivedAt: null,
        createdAt: '2026-11-10T22:41:00.000Z',
        updatedAt: '2026-11-10T22:41:00.000Z',
      }),
    )
    const problems: string[] = []

    const store = await SessionStore.open({ dir, onProblem: (m) => problems.push(m) })

    expect(store.list()).toEqual([])
    expect(problems).toEqual([
      `skipped ${path}: not a current session file: started: Invalid input: expected boolean, received undefined; unseen: Invalid input: expected boolean, received undefined; file: Unrecognized keys: "firstMessageSent", "seenAt"`,
    ])
  })

  it('delivers new events to subscribers until they unsubscribe', async () => {
    const store = await SessionStore.open({ dir })
    store.save(session('a'))
    const seen: number[] = []
    const stop = store.subscribe('a', (events) => seen.push(...events.map((e) => e.seq)))
    store.append('a', [{ kind: 'title', text: '1' }, { kind: 'title', text: '2' }], '2026-11-10T22:42:00.000Z')
    stop()
    store.append('a', [{ kind: 'title', text: '3' }], '2026-11-10T22:42:00.000Z')
    expect(seen).toEqual([1, 2])
    await store.flush()
  })

  it('refuses a session id that is not a safe file name', async () => {
    const store = await SessionStore.open({ dir })
    expect(() => {
      store.save(session('../x'))
    }).toThrow('session id "../x" is not usable as a file name')
    await store.flush()
  })
})
