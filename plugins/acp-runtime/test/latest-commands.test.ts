import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Session } from '@mishu/protocol'
import type { AgentCommand } from '@mishu/protocol'
import { AgentRegistry, SessionService } from '../src/index.ts'
import { SessionStore } from '../src/store.ts'
import { removeDir, tempDir } from './helpers.ts'

let dir = ''
let store: SessionStore
let sessions: SessionService
beforeEach(async () => {
  dir = await tempDir('mishu-commands-')
  store = await SessionStore.open({ dir })
  sessions = new SessionService({ store, agents: await AgentRegistry.open({ dataDir: dir, env: { ...process.env, MISHU_DEV_FAKE_AGENT: '1' } }) })
})
afterEach(async () => {
  await sessions.close()
  await removeDir(dir)
})

const day = (n: number) => `2026-11-${String(n).padStart(2, '0')}T10:00:00.000Z`

function seed(id: string, agent: 'fake' | 'codex', updatedAt: string, announced: AgentCommand[][]): void {
  store.save(
    Session.parse({ id, agent, owner: 'ling', cwd: '/work', extraDirs: [], appMode: 'default', config: {}, title: id, titleLocked: false, started: true, unseen: false, unsent: [], gone: false, archivedAt: null, createdAt: updatedAt, updatedAt }),
  )
  for (const commands of announced) store.append(id, [{ kind: 'commands', commands }], updatedAt)
}

const review: AgentCommand = { name: 'review', description: 'Review code', hint: 'what to review' }
const init: AgentCommand = { name: 'init', description: 'Set up' }

describe('SessionService.latestCommands', () => {
  it('has nothing for an agent that never announced commands', () => {
    seed('quiet', 'fake', day(1), [])
    expect(sessions.latestCommands('fake')).toEqual([])
    expect(sessions.latestCommands('pi')).toEqual([])
  })

  it('takes the last announcement of the newest session that has one', () => {
    seed('old', 'fake', day(1), [[init]])
    seed('mid', 'fake', day(2), [[init], [init, review]])
    seed('new', 'fake', day(3), [])
    seed('other-agent', 'codex', day(4), [[{ name: 'compact', description: 'Compact' }]])
    expect(sessions.latestCommands('fake')).toEqual([init, review])
  })

  it('looks only at the 20 newest sessions of the agent', () => {
    seed('ancient', 'fake', day(1), [[init]])
    for (let n = 0; n < 20; n += 1) seed(`silent-${String(n)}`, 'fake', `2026-12-${String(n + 1).padStart(2, '0')}T10:00:00.000Z`, [])
    expect(sessions.latestCommands('fake')).toEqual([])
  })

  it('still finds the announcement of the 20th newest session of the agent', () => {
    seed('twentieth', 'fake', day(1), [[init]])
    for (let n = 0; n < 19; n += 1) seed(`silent-${String(n)}`, 'fake', `2026-12-${String(n + 1).padStart(2, '0')}T10:00:00.000Z`, [])
    expect(sessions.latestCommands('fake')).toEqual([init])
  })
})
