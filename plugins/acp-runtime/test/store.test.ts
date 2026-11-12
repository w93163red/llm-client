import { appendFile, chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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

    first.delete('a')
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

  describe('a damaged event line', () => {
    const eventsPath = () => join(dir, 'sessions', 'a.events.jsonl')
    const TS = ['2026-11-10T22:42:00.000Z', '2026-11-10T22:42:01.000Z', '2026-11-10T22:42:02.000Z'] as const

    async function writeThree(): Promise<[string, string, string]> {
      const store = await SessionStore.open({ dir })
      store.save(session('a'))
      store.append('a', [{ kind: 'title', text: 'one' }], TS[0])
      store.append('a', [{ kind: 'title', text: 'two' }], TS[1])
      store.append('a', [{ kind: 'title', text: 'three' }], TS[2])
      await store.flush()
      const [first = '', second = '', third = ''] = (await readFile(eventsPath(), 'utf8')).split('\n')
      return [first, second, third]
    }

    const shape = (store: SessionStore) =>
      store.events('a').map((event) => (event.kind === 'title' ? `${String(event.seq)}:${event.text}` : `${String(event.seq)}:${event.kind}@${event.ts}`))

    async function backups(): Promise<string[]> {
      return (await readdir(join(dir, 'sessions'))).filter((name) => name.includes('.corrupt-'))
    }

    it('keeps the session and every other event when the first line is damaged', async () => {
      const lines = await writeThree()
      await writeFile(eventsPath(), `{"seq":1,"ts":\n${lines[1]}\n${lines[2]}\n`)
      const problems: string[] = []

      const store = await SessionStore.open({ dir, onProblem: (m) => problems.push(m) })

      expect(shape(store)).toEqual(['1:error@2026-11-10T22:41:00.000Z', '2:two', '3:three'])
      expect(store.lastSeq('a')).toBe(3)
      const marker = store.events('a')[0]
      expect(marker?.kind === 'error' && marker.source).toBe('app')
      expect(marker?.kind === 'error' && marker.message).toMatch(/^Line 1 of this conversation's saved log was damaged/)
      const [backup = ''] = await backups()
      expect(await backups()).toHaveLength(1)
      expect(await readFile(join(dir, 'sessions', backup), 'utf8')).toBe(`{"seq":1,"ts":\n${lines[1]}\n${lines[2]}\n`)
      expect(problems).toEqual([
        `repaired ${eventsPath()}: line 1 could not be read and was replaced by a marker; the original is saved as ${join(dir, 'sessions', backup)}`,
      ])
    })

    it('keeps the session, the seq numbers and the neighbours when a middle line is damaged, and reports it once', async () => {
      const lines = await writeThree()
      const original = `${lines[0]}\n\u0000\u0000garbage\n${lines[2]}\n`
      await writeFile(eventsPath(), original)
      const problems: string[] = []

      const store = await SessionStore.open({ dir, onProblem: (m) => problems.push(m) })

      expect(shape(store)).toEqual(['1:one', '2:error@2026-11-10T22:42:00.000Z', '3:three'])
      expect(store.list().map((s) => s.id)).toEqual(['a'])
      const [backup = ''] = await backups()
      expect(await readFile(join(dir, 'sessions', backup), 'utf8')).toBe(original)
      expect(problems).toHaveLength(1)

      const quiet: string[] = []
      const again = await SessionStore.open({ dir, onProblem: (m) => quiet.push(m) })
      again.append('a', [{ kind: 'title', text: 'four' }], '2026-11-10T22:43:00.000Z')
      await again.flush()
      const third = await SessionStore.open({ dir, onProblem: (m) => quiet.push(m) })

      expect(quiet).toEqual([])
      expect(await backups()).toHaveLength(1)
      expect(shape(third)).toEqual(['1:one', '2:error@2026-11-10T22:42:00.000Z', '3:three', '4:four'])
    })

    it('replaces a line that is valid JSON but not an event', async () => {
      const lines = await writeThree()
      await writeFile(eventsPath(), `${lines[0]}\n{"seq":2,"kind":"nope"}\n${lines[2]}\n`)

      const store = await SessionStore.open({ dir, onProblem: () => undefined })

      expect(shape(store)).toEqual(['1:one', '2:error@2026-11-10T22:42:00.000Z', '3:three'])
    })

    it('replaces a damaged last whole line and keeps the earlier events', async () => {
      const lines = await writeThree()
      await writeFile(eventsPath(), `${lines[0]}\n${lines[1]}\n{"seq":3,"ts"\n`)

      const store = await SessionStore.open({ dir, onProblem: () => undefined })

      expect(shape(store)).toEqual(['1:one', '2:two', '3:error@2026-11-10T22:42:01.000Z'])
      store.append('a', [{ kind: 'title', text: 'four' }], '2026-11-10T22:43:00.000Z')
      expect(store.lastSeq('a')).toBe(4)
    })

    it('replaces a damaged line and cuts a torn tail after it', async () => {
      const lines = await writeThree()
      await writeFile(eventsPath(), `${lines[0]}\n${lines[1]}\n\u0001bad\n{"seq":4,"ts":"2026-11-10T22:42:03.000Z","kind":"ti`)
      const problems: string[] = []

      const store = await SessionStore.open({ dir, onProblem: (m) => problems.push(m) })
      store.append('a', [{ kind: 'title', text: 'four' }], '2026-11-10T22:43:00.000Z')
      await store.flush()

      expect(shape(store)).toEqual(['1:one', '2:two', '3:error@2026-11-10T22:42:01.000Z', '4:four'])
      expect(problems).toHaveLength(1)
      expect(problems[0]).toContain('line 3 could not be read')
      const [backup = ''] = await backups()
      expect(await readFile(join(dir, 'sessions', backup), 'utf8')).toMatch(/\{"seq":4,"ts":"2026-11-10T22:42:03.000Z","kind":"ti$/)
      const reopened = await SessionStore.open({ dir, onProblem: () => undefined })
      expect(shape(reopened)).toEqual(shape(store))
    })

    it('leaves the file alone and reports the session as skipped when the backup cannot be made', async () => {
      const lines = await writeThree()
      const damaged = `${lines[0]}\nbad\n${lines[2]}\n`
      await writeFile(eventsPath(), damaged)
      const problems: string[] = []
      await chmod(join(dir, 'sessions'), 0o555)
      try {
        const store = await SessionStore.open({ dir, onProblem: (m) => problems.push(m) })
        expect(store.get('a')).toBeUndefined()
      } finally {
        await chmod(join(dir, 'sessions'), 0o755)
      }

      expect(await readFile(eventsPath(), 'utf8')).toBe(damaged)
      expect(problems).toHaveLength(1)
      expect(problems[0]).toMatch(/^skipped .*a\.json: EACCES/)
    })

    it('keeps both originals when two repairs happen in the same millisecond', async () => {
      const lines = await writeThree()
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-11T00:00:00.000Z') })
      try {
        await writeFile(eventsPath(), `${lines[0]}\nfirst bad\n${lines[2]}\n`)
        await SessionStore.open({ dir, onProblem: () => undefined })
        await writeFile(eventsPath(), `${lines[0]}\nsecond bad\n${lines[2]}\n`)
        const store = await SessionStore.open({ dir, onProblem: () => undefined })
        expect(shape(store)).toEqual(['1:one', '2:error@2026-11-10T22:42:00.000Z', '3:three'])
      } finally {
        vi.useRealTimers()
      }

      const names = await backups()
      const [, secondBackup = ''] = names
      expect(names).toEqual(['a.events.jsonl.corrupt-20261111T000000000Z', 'a.events.jsonl.corrupt-20261111T000000000Z-2'])
      expect(await readFile(join(dir, 'sessions', secondBackup), 'utf8')).toContain('second bad')
    })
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

  it('deletes a session with its event file and the copies saved when lines were damaged', async () => {
    const sessionsDir = join(dir, 'sessions')
    const store = await SessionStore.open({ dir })
    store.save(session('a'))
    store.save(session('b'))
    store.append('a', [{ kind: 'title', text: 'one' }], '2026-11-10T22:42:00.000Z')
    await store.flush()
    await writeFile(join(sessionsDir, 'a.events.jsonl.corrupt-20261111T000000000Z'), 'x')
    await writeFile(join(sessionsDir, 'ab.events.jsonl.corrupt-20261111T000000000Z'), 'x')

    store.delete('a')
    await store.flush()

    expect(store.get('a')).toBeUndefined()
    expect((await readdir(sessionsDir)).sort()).toEqual(['ab.events.jsonl.corrupt-20261111T000000000Z', 'b.json'])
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

  it('does not fsync or publish anything for a durable append of no events', async () => {
    const store = await SessionStore.open({ dir })
    store.save(session('a'))
    const synced = vi.spyOn(store, 'syncEvents')
    const seen: number[] = []
    store.subscribe('a', (events) => seen.push(...events.map((e) => e.seq)))
    await store.appendDurably('a', [], '2026-11-10T22:42:00.000Z')
    expect(synced).not.toHaveBeenCalled()
    expect(seen).toEqual([])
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
