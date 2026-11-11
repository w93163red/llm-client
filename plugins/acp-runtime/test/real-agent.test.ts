import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AgentId } from '@mishu/protocol'
import { boot, removeDir, tempDir } from './helpers.ts'

const requested = process.env['MISHU_REAL_AGENT']

describe.skipIf(!requested)('real agent smoke (MISHU_REAL_AGENT)', () => {
  let dataDir = ''
  let workDir = ''
  beforeEach(async () => {
    dataDir = await tempDir('mishu-real-data-')
    workDir = await tempDir('mishu-real-work-')
  })
  afterEach(async () => {
    await removeDir(dataDir)
    await removeDir(workDir)
  })

  it('answers "Reply with exactly: pong" with pong', { timeout: 240_000 }, async () => {
    const agent = AgentId.parse(requested)
    const { host, sessions } = await boot(dataDir)
    try {
      const { id } = await sessions.create({ agent, cwd: workDir })

      const result = await (await sessions.prompt(id, 'Reply with exactly: pong')).done

      const text = sessions
        .events(id)
        .flatMap((e) => (e.kind === 'assistant' ? [e.text] : []))
        .join('\n')
      expect(result).toEqual({ kind: 'stopped', stopReason: 'end_turn' })
      expect(text.toLowerCase()).toContain('pong')
    } finally {
      await sessions.close()
      await host.dispose()
    }
  })
})
