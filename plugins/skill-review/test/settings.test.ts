import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { TranscriptEvent } from '@mishu/protocol'
import { afterEach, describe, expect, it } from 'vitest'
import { SkillReviewError } from '../src/index.ts'
import { buildDigest, buildReviewPrompt, DEFAULT_PROMPT } from '../src/prompt.ts'
import { removeDir, startRig, waitFor } from './helpers.ts'
import type { Rig } from './helpers.ts'

const rigs: Rig[] = []
const dirs: string[] = []

afterEach(async () => {
  for (const rig of rigs.splice(0)) await rig.stop()
  for (const dir of dirs.splice(0)) await removeDir(dir)
})

async function rig(dir?: string): Promise<Rig> {
  const started = await startRig(dir === undefined ? {} : { dir })
  rigs.push(started)
  if (dir === undefined) dirs.push(started.dir)
  return started
}

describe('settings', () => {
  it('starts with the defaults of the settings screen', async () => {
    const r = await rig()
    expect(r.review.settings()).toEqual({
      enabled: true,
      threshold: 15,
      style: 'inline',
      waitUntilIdle: true,
      reviewModel: null,
      includeSubagents: false,
      skipNonInteractive: true,
      bodyLimit: 24000,
      refsLimit: 40000,
      library: r.library,
      publishTo: [r.claudeSkills, r.agentsSkills],
      prompt: DEFAULT_PROMPT,
    })
  })

  it('publishes the current values in one settings.section entry and replaces it on every update', async () => {
    const r = await rig()
    await r.review.update({ threshold: 7 })
    await r.review.update({ threshold: 9, style: 'fork' })

    const entries = r.host.slots.list('settings.section')
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      plugin: 'skill-review',
      id: 'self-improvement',
      payload: { title: 'Self-improvement', page: { id: 'skills', label: 'Skills', icon: 'book-open' }, settings: { threshold: 9, style: 'fork' }, routes: { settings: '/api/skill-review/settings' } },
    })
  })

  it('keeps one settings.section entry when updates overlap', async () => {
    const r = await rig()
    await Promise.all([r.review.update({ threshold: 7 }), r.review.update({ threshold: 9 }), r.review.update({ threshold: 11 })])

    const entries = r.host.slots.list('settings.section')
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ payload: { settings: { threshold: 11 } } })
  })

  it('applies every field of overlapping updates, in call order, to memory and disk', async () => {
    const r = await rig()
    const results = await Promise.all([r.review.update({ threshold: 7 }), r.review.update({ style: 'fork' }), r.review.update({ threshold: 11 })])

    expect(results.map((s) => [s.threshold, s.style])).toEqual([[7, 'inline'], [7, 'fork'], [11, 'fork']])
    expect(r.review.settings()).toMatchObject({ threshold: 11, style: 'fork' })
    const stored: unknown = JSON.parse(await readFile(join(r.dir, 'skill-review', 'settings.json'), 'utf8'))
    expect(stored).toMatchObject({ threshold: 11, style: 'fork' })
  })

  it('keeps updated values across a restart', async () => {
    const first = await rig()
    await first.review.update({ threshold: 3, includeSubagents: true, reviewModel: 'fake-smart' })
    await first.stop()
    rigs.splice(rigs.indexOf(first), 1)

    const second = await rig(first.dir)
    expect(second.review.settings()).toMatchObject({ threshold: 3, includeSubagents: true, reviewModel: 'fake-smart' })
  })

  it('rejects values outside their range and leaves the settings alone', async () => {
    const r = await rig()
    await expect(r.review.update({ threshold: 0 })).rejects.toThrow(SkillReviewError)
    await expect(r.review.update({ library: 'relative/path' })).rejects.toMatchObject({ code: 'bad-request' })
    expect(r.review.settings().threshold).toBe(15)
  })

  it('shows the review row text for a finished review through the log', async () => {
    const r = await rig()
    await r.review.update({ threshold: 2 })
    const { id } = await r.sessions.create({ agent: 'fake', cwd: '/work' })
    await (await r.sessions.prompt(id, 'tools 3')).done
    await waitFor(() => r.review.log().length === 1, 'the review')
    expect(r.review.log(id).map((e) => e.line)).toEqual(['Skill review: nothing saved'])
    expect(r.review.log('other')).toEqual([])
  })
})

describe('review prompt', () => {
  it('fills the placeholders, names the owners and starts with the marker', () => {
    const prompt = buildReviewPrompt({
      template: 'Library {library}. {toolCalls} calls. Body {bodyLimit}, refs {refsLimit}.\n{ownership}',
      toolCalls: 17,
      library: '/lib',
      bodyLimit: 24000,
      refsLimit: 40000,
      ownership: { agent: ['a', 'b'], user: ['c'], autoUpdate: [] },
    })
    expect(prompt).toBe(
      [
        '[skill-review] Library /lib. 17 calls. Body 24000, refs 40000.',
        "Ownership: patch agent-owned skills freely. A skill the user owns is read-only: describe the change you would make in your reply instead, unless it allows auto-update. A skill missing from this list counts as the user's.",
        'Agent-owned: a, b.',
        'User-owned with auto-update: none.',
        'User-owned, read-only: c.',
      ].join('\n'),
    )
  })

  it('appends a digest of the newest turns that fits the budget', () => {
    const ts = '2026-11-10T00:00:00.000Z'
    const events = TranscriptEvent.array().parse([
      { seq: 1, ts, kind: 'user', id: 'u', text: 'fix the build', images: [] },
      { seq: 2, ts, kind: 'tool.start', toolCallId: 't', title: 'Run npm test', toolKind: 'execute', rawInput: null },
      { seq: 3, ts, kind: 'assistant', messageId: 'm', text: 'fixed' },
    ])
    expect(buildDigest(events)).toBe('User: fix the build\nTool: Run npm test\nAgent: fixed')
  })
})
