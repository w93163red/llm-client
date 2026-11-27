import fc from 'fast-check'
import { expect, it } from 'vitest'
import { TranscriptEvent } from '@mishu/protocol'
import {
  commandSequence,
  cutQueuedBytes,
  eventsFile,
  fileSize,
  freshDir,
  numRuns,
  RecordIds,
  removeDir,
  seed,
  SESSION_ID,
  session,
  startLifetime,
  storeCommands,
} from './harness.ts'
import { SessionStore } from '../../../../plugins/acp-runtime/src/store.ts'

const TS = '2026-11-11T00:00:00.000Z'
const SEEDED = fc.integer({ min: 0, max: 8 })

function carriedTitles(count: number): TranscriptEvent[] {
  return new RecordIds().drafts(count).map((draft, index) => TranscriptEvent.parse({ ...draft, seq: index + 1, ts: TS, carried: true }))
}

const kindsOf = (store: SessionStore) => store.events(SESSION_ID).map((event) => (event.carried === true ? 'carried' : 'live'))

it('SeededLogKeepsPrefix: a log seeded once before any subscriber reopens, after every crash and restart, as a prefix of itself with contiguous seq numbers and the carried flag intact', async () => {
  await fc.assert(
    fc.asyncProperty(SEEDED, commandSequence(storeCommands.slice(0, 4)), async (carried, commands) => {
      const dir = await freshDir()
      let store = await SessionStore.open({ dir, onProblem: () => undefined })
      try {
        const ids = new RecordIds()
        store.save(session())
        store.seed(SESSION_ID, carriedTitles(carried))
        await store.flush()
        let durable = await fileSize(eventsFile(dir))
        for (const command of commands) {
          if (command.op === 'append') store.append(SESSION_ID, ids.drafts(command.count), TS)
          if (command.op === 'flush') {
            await store.flush()
            durable = await fileSize(eventsFile(dir))
          }
          if (command.op !== 'restart' && command.op !== 'crash') continue
          const before = kindsOf(store)
          await store.flush()
          if (command.op === 'crash') await cutQueuedBytes(eventsFile(dir), durable, command.keepPermille)
          store = await SessionStore.open({ dir, onProblem: () => undefined })
          durable = await fileSize(eventsFile(dir))
          const after = kindsOf(store)
          expect(after, `the reopened log is a prefix of the log before the ${command.op}`).toEqual(before.slice(0, after.length))
          expect(store.events(SESSION_ID).map((event) => event.seq)).toEqual(after.map((_, index) => index + 1))
          expect(after.filter((kind) => kind === 'carried').length, 'a carried event is never made live and a live one never carried').toBe(Math.min(carried, after.length))
        }
      } finally {
        await store.flush()
        await removeDir(dir)
      }
    }),
    { numRuns, ...(seed === undefined ? {} : { seed }) },
  )
}, 120_000)

it('SeededLogResumesGapFree: a client holding any cursor inside the seeded prefix, or past it, resumes a seeded session with no gap and no duplicate', async () => {
  await fc.assert(
    fc.asyncProperty(SEEDED, fc.integer({ min: 0, max: 3 }), fc.integer({ min: 0, max: 1000 }), async (carried, live, cutPermille) => {
      const dir = await freshDir()
      const { server, store } = await startLifetime(dir)
      try {
        store.save(session())
        store.seed(SESSION_ID, carriedTitles(carried))
        store.append(SESSION_ID, new RecordIds().drafts(live), TS)
        const total = carried + live
        const cut = Math.floor((cutPermille * total) / 1000)
        const response = await fetch(`${server.url}/api/sessions/${SESSION_ID}/events`, cut === 0 ? {} : { headers: { 'last-event-id': `${server.epoch}.${String(cut)}` } })
        const reader: ReadableStreamDefaultReader<Uint8Array> | undefined = response.body?.getReader()
        if (reader === undefined) throw new Error('no stream body')
        const decoder = new TextDecoder()
        let text = ''
        while (!text.includes('event: synced')) {
          const { value, done } = await reader.read()
          if (done) break
          text += decoder.decode(value, { stream: true })
        }
        await reader.cancel()
        expect(text.includes('event: reset'), 'a cursor of this epoch inside the log is never reset').toBe(false)
        const seqs = [...text.matchAll(/^data: (\{"seq":(\d+).*)$/gm)].map((match) => Number(match[2]))
        expect(seqs).toEqual(Array.from({ length: total - cut }, (_, index) => cut + index + 1))
      } finally {
        await server.close()
        await removeDir(dir)
      }
    }),
    { numRuns: Math.min(numRuns, 60), ...(seed === undefined ? {} : { seed }) },
  )
}, 180_000)
