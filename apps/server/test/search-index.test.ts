import { copyFileSync, existsSync, rmSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TranscriptEvent } from '@mishu/protocol'
import { SearchIndex } from '../src/search/search-index.ts'
import type { SearchSource } from '../src/search/search-index.ts'
import { removeDir, tempDir } from './helpers.ts'

const TS = '2026-11-11T10:00:00.000Z'

function event(body: Record<string, unknown>, seq: number): TranscriptEvent {
  return TranscriptEvent.parse({ seq, ts: TS, ...body })
}

class FakeSource implements SearchSource {
  readonly titles = new Map<string, string>()
  readonly log = new Map<string, TranscriptEvent[]>()
  readonly observers = new Set<(id: string, events: readonly TranscriptEvent[]) => void>()

  add(id: string, title: string, bodies: Record<string, unknown>[], from = 1): void {
    this.titles.set(id, title)
    const events = bodies.map((body, i) => event(body, from + i))
    this.log.set(id, [...(this.log.get(id) ?? []), ...events])
  }

  append(id: string, bodies: Record<string, unknown>[]): void {
    const events = this.log.get(id) ?? []
    const added = bodies.map((body, i) => event(body, (events.at(-1)?.seq ?? 0) + 1 + i))
    this.log.set(id, [...events, ...added])
    for (const observer of this.observers) observer(id, added)
  }

  list() {
    return [...this.titles].map(([id, title]) => ({ id, title }))
  }
  events(id: string) {
    return this.log.get(id) ?? []
  }
  lastSeq(id: string) {
    return this.log.get(id)?.at(-1)?.seq ?? 0
  }
  observe(observer: (id: string, events: readonly TranscriptEvent[]) => void) {
    this.observers.add(observer)
    return () => {
      this.observers.delete(observer)
    }
  }
}

const user = (text: string, id = `u-${text}`) => ({ kind: 'user', id, text, images: [] })
const assistant = (text: string, messageId = `m-${text}`) => ({ kind: 'assistant', messageId, text })
const tool = (title: string, toolCallId = `t-${title}`) => ({ kind: 'tool.start', toolCallId, title, toolKind: 'other' })

let dir = ''
let path = ''
beforeEach(async () => {
  dir = await tempDir()
  path = join(dir, 'search.db')
})
afterEach(async () => {
  await removeDir(dir)
})

async function open(source: FakeSource): Promise<SearchIndex> {
  const index = SearchIndex.open({ path, source })
  await index.whenCaughtUp()
  return index
}

describe('SearchIndex', () => {
  it('finds English case-insensitively with a marked snippet and an anchor for the event', async () => {
    const source = new FakeSource()
    source.add('a', 'Alpha', [user('please fix the Migration script'), assistant('the migration is done')])
    const index = await open(source)

    const { groups, indexing } = index.search('MIGRATION')

    expect(indexing).toBe(false)
    expect(groups).toHaveLength(1)
    const hits = [...(groups[0]?.hits ?? [])].sort((x, y) => x.seq - y.seq)
    expect(hits.map((hit) => [hit.seq, hit.kind, hit.anchor])).toEqual([
      [1, 'user', 'user:u-please fix the Migration script'],
      [2, 'assistant', 'assistant:m-the migration is done'],
    ])
    expect(hits.map((hit) => hit.snippet)).toEqual(['please fix the \uE000Migration\uE001 script', 'the \uE000migration\uE001 is done'])
    await index.close()
  })

  it('finds Chinese with 3 or more characters through MATCH and with 2 through LIKE', async () => {
    const source = new FakeSource()
    source.add('zh', '中文会话', [user('修复登录页面的崩溃问题')])
    source.add('en', 'Other', [user('nothing relevant here')])
    const index = await open(source)

    const three = index.search('登录页')
    const two = index.search('登录')

    expect(three.groups.map((group) => group.sessionId)).toEqual(['zh'])
    expect(three.groups[0]?.hits[0]?.snippet).toBe('修复\uE000登录页\uE001面的崩溃问题')
    expect(two.groups.map((group) => group.sessionId)).toEqual(['zh'])
    expect(two.groups[0]?.hits[0]?.snippet).toBe('修复\uE000登录\uE001页面的崩溃问题')
    expect(index.search('登出').groups).toEqual([])
    await index.close()
  })

  it('treats % and _ literally in a short query', async () => {
    const source = new FakeSource()
    source.add('a', 'A', [user('100% done'), user('plain words')])
    const index = await open(source)

    expect(index.search('%').groups[0]?.hits.map((hit) => hit.seq)).toEqual([1])
    expect(index.search('_').groups).toEqual([])
    await index.close()
  })

  it('indexes tool-call titles and session titles, and skips deltas, thoughts and skill-review prompts', async () => {
    const source = new FakeSource()
    source.add('a', 'Refactor the parser', [
      tool('Run unit tests'),
      { kind: 'reasoning.delta', messageId: 'r', text: 'secret thoughts about quokkas' },
      { kind: 'assistant.delta', messageId: 'm', text: 'streamingdelta' },
      { kind: 'user', id: 'review', text: 'review prompt about quokkas', images: [], origin: 'skill-review' },
    ])
    const index = await open(source)

    expect(index.search('unit tests').groups[0]?.hits).toMatchObject([{ kind: 'tool', anchor: 'tool:t-Run unit tests' }])
    expect(index.search('quokkas').groups).toEqual([])
    expect(index.search('streamingdelta').groups).toEqual([])
    expect(index.search('parser').groups).toMatchObject([{ sessionId: 'a', title: 'Refactor the parser', titleSnippet: 'Refactor the \uE000parser\uE001', hits: [] }])
    await index.close()
  })

  it('never lets a private-use marker from a transcript into a snippet', async () => {
    const source = new FakeSource()
    source.add('a', 'A', [user('before \uE000fake\uE001 target after')])
    const index = await open(source)

    const snippet = index.search('target').groups[0]?.hits[0]?.snippet
    expect(snippet).toBe('before \uFFFDfake\uFFFD \uE000target\uE001 after')
    await index.close()
  })

  it('indexes events observed live, and a search sees them before the flush timer fires', async () => {
    const source = new FakeSource()
    source.add('a', 'A', [user('first')])
    const index = await open(source)

    source.append('a', [assistant('a live reply about walruses')])

    expect(index.search('walruses').groups[0]?.hits).toMatchObject([{ seq: 2, kind: 'assistant' }])
    await index.close()
  })

  it('catches up from the cursor after a restart and does not duplicate rows', async () => {
    const source = new FakeSource()
    source.add('a', 'A', [user('alpha one'), assistant('alpha two')])
    await (await open(source)).close()

    source.add('a', 'A', [user('alpha three')], 3)
    const index = await open(source)

    expect(index.search('alpha').groups[0]?.hits.map((hit) => hit.seq)).toEqual([1, 2, 3])
    await index.close()
  })

  it('trims indexed rows whose events never reached disk', async () => {
    const source = new FakeSource()
    source.add('a', 'A', [user('kept line'), user('lost line')])
    await (await open(source)).close()

    source.log.set('a', (source.log.get('a') ?? []).slice(0, 1))
    const index = await open(source)

    expect(index.search('line').groups[0]?.hits.map((hit) => hit.seq)).toEqual([1])
    source.append('a', [user('replacement line')])
    expect(index.search('line').groups[0]?.hits.map((hit) => hit.seq)).toEqual([1, 2])
    await index.close()
  })

  it('drops a session that no longer exists, on the next search and after a restart', async () => {
    const source = new FakeSource()
    source.add('a', 'A', [user('shared words')])
    source.add('b', 'B', [user('shared words too')])
    const index = await open(source)

    source.titles.delete('a')
    expect(index.search('shared').groups.map((group) => group.sessionId)).toEqual(['b'])
    await index.close()

    source.titles.delete('b')
    const reopened = await open(source)
    expect(reopened.search('shared').groups).toEqual([])
    await reopened.close()
  })

  it('purges a deleted session from the file, so a session reusing its id starts empty', async () => {
    const source = new FakeSource()
    source.add('a', 'A', [user('secret words')])
    const index = await open(source)
    source.titles.delete('a')
    expect(index.search('secret').groups).toEqual([])

    source.titles.set('a', 'A again')
    source.log.set('a', [])

    expect(index.search('secret').groups).toEqual([])
    await index.close()
  })

  it('ignores an event delivered twice', async () => {
    const source = new FakeSource()
    source.add('a', 'A', [user('first')])
    const index = await open(source)
    const repeated = [event(user('once only'), 2)]

    for (const observer of source.observers) {
      observer('a', repeated)
      observer('a', repeated)
    }

    expect(index.search('once only').groups[0]?.hits.map((hit) => hit.seq)).toEqual([2])
    await index.close()
  })

  it('rebuilds from the event log when search.db is missing', async () => {
    const source = new FakeSource()
    source.add('a', 'A', [user('rebuild me')])
    await (await open(source)).close()
    rmSync(path)

    const index = await open(source)

    expect(index.search('rebuild').groups[0]?.hits.map((hit) => hit.seq)).toEqual([1])
    await index.close()
  })

  it('returns at most three hits per session', async () => {
    const source = new FakeSource()
    source.add('a', 'A', [user('needle 1'), user('needle 2'), user('needle 3'), user('needle 4'), user('needle 5')])
    const index = await open(source)

    expect(index.search('needle').groups[0]?.hits).toHaveLength(3)
    await index.close()
  })

  it('lists the sessions once while it catches up', async () => {
    const source = new FakeSource()
    source.add('a', 'A', [user('one')])
    source.add('b', 'B', [user('two')])
    let lists = 0
    const list = source.list.bind(source)
    source.list = () => {
      lists++
      return list()
    }

    await (await open(source)).close()

    expect(lists).toBe(1)
  })

  it('does not replay a stale -wal over a new search.db', async () => {
    const old = new FakeSource()
    old.add('a', 'A', [user('stale words')])
    const first = await open(old)
    copyFileSync(`${path}-wal`, join(dir, 'stale-wal'))
    await first.close()
    rmSync(path)
    rmSync(`${path}-wal`, { force: true })
    rmSync(`${path}-shm`, { force: true })
    copyFileSync(join(dir, 'stale-wal'), `${path}-wal`)
    expect(existsSync(path)).toBe(false)

    const source = new FakeSource()
    source.add('a', 'A', [user('fresh words')])
    const index = await open(source)

    expect(index.search('stale').groups).toEqual([])
    expect(index.search('fresh').groups[0]?.hits.map((hit) => hit.seq)).toEqual([1])
    await index.close()
  })

  it('stays silent when search.db is missing and reports one problem when it cannot be used', async () => {
    const source = new FakeSource()
    source.add('a', 'A', [user('keep me')])
    const problems: string[] = []
    const reopen = async () => {
      const index = SearchIndex.open({ path, source, onProblem: (message) => problems.push(message) })
      await index.whenCaughtUp()
      const seqs = index.search('keep').groups[0]?.hits.map((hit) => hit.seq)
      await index.close()
      return seqs
    }

    expect(await reopen()).toEqual([1])
    expect(problems).toEqual([])

    const db = new DatabaseSync(path)
    db.exec("UPDATE meta SET value = '0' WHERE key = 'schema_version'")
    db.close()
    expect(await reopen()).toEqual([1])
    expect(problems).toEqual([`rebuilding ${path}: schema version 0`])

    writeFileSync(path, 'this is not a database, but long enough to look like one'.repeat(40))
    expect(await reopen()).toEqual([1])
    expect(problems).toHaveLength(2)
    expect(problems[1]).toMatch(`rebuilding ${path}: `)
  })
})
