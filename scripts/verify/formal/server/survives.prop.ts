import { readFile, writeFile } from 'node:fs/promises'
import fc from 'fast-check'
import { expect, it } from 'vitest'
import { SessionStore } from '../../../../plugins/acp-runtime/src/store.ts'
import { commandSequence, cutQueuedBytes, eventsFile, fileSize, freshDir, numRuns, RecordIds, removeDir, seed, SESSION_ID, session, storeCommands } from './harness.ts'

const texts = (store: SessionStore) => store.events(SESSION_ID).map((event) => (event.kind === 'title' ? event.text : event.kind))

it('RestartKeepsPrefix and OneMarkerPerCorruption: every crash, restart and damaged line reopens the session with its log, a damaged line shown as one marker', async () => {
  await fc.assert(
    fc.asyncProperty(commandSequence(storeCommands), async (commands) => {
      const dir = await freshDir()
      let store = await SessionStore.open({ dir, onProblem: () => undefined })
      try {
        const ids = new RecordIds()
        store.save(session())
        await store.flush()
        let durable = 0
        for (const command of commands) {
          if (command.op === 'append') store.append(SESSION_ID, ids.drafts(command.count), '2026-11-11T00:00:00.000Z')
          if (command.op === 'flush') {
            await store.flush()
            durable = await fileSize(eventsFile(dir))
          }
          if (command.op !== 'restart' && command.op !== 'crash' && command.op !== 'corrupt') continue
          const before = texts(store)
          await store.flush()
          let damaged = -1
          if (command.op === 'corrupt') {
            if (before.length === 0) continue
            const lines = (await readFile(eventsFile(dir), 'utf8')).split('\n').slice(0, before.length)
            damaged = Math.floor((command.atPermille * lines.length) / 1000)
            lines[damaged] = '{"seq":'
            await writeFile(eventsFile(dir), `${lines.join('\n')}\n`)
          }
          if (command.op === 'crash') await cutQueuedBytes(eventsFile(dir), durable, command.keepPermille)
          store = await SessionStore.open({ dir, onProblem: () => undefined })
          durable = await fileSize(eventsFile(dir))
          expect(store.get(SESSION_ID)?.id, `session ${SESSION_ID} is listed after the ${command.op}`).toBe(SESSION_ID)
          const after = texts(store)
          const expected = before.map((text, index) => (index === damaged ? 'error' : text))
          expect(after, `the reopened log is a prefix of the log before the ${command.op}, a damaged line shown as a marker`).toEqual(expected.slice(0, after.length))
          expect(store.events(SESSION_ID).map((event) => event.seq)).toEqual(after.map((_, index) => index + 1))
        }
      } finally {
        await store.flush()
        await removeDir(dir)
      }
    }),
    { numRuns, ...(seed === undefined ? {} : { seed }) },
  )
}, 120_000)
