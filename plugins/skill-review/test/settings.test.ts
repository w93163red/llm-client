import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { TranscriptEvent } from '@mishu/protocol'
import { afterEach, describe, expect, it } from 'vitest'
import { SkillReviewError } from '../src/index.ts'
import { buildDigest, buildReviewPrompt, DEFAULT_PROMPT } from '../src/prompt.ts'
import { removeDir, startRig, tempDir, waitFor, writeText } from './helpers.ts'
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
      sourceSyncHours: 6,
      library: r.library,
      publishTo: [r.claudeSkills, r.agentsSkills, r.piSkills],
      userRegistry: join(r.dir, 'home', '.claude', 'state', 'skill-provenance.json'),
      writingSkill: 'paper-writing',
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

  it('stores no prompt while it is the default, and stores a prompt the user wrote', async () => {
    const r = await rig()
    const path = join(r.dir, 'skill-review', 'settings.json')
    await r.review.update({ threshold: 7 })
    expect(Object.keys(JSON.parse(await readFile(path, 'utf8')) as object)).not.toContain('prompt')
    await r.review.update({ prompt: 'Save nothing.' })
    expect((JSON.parse(await readFile(path, 'utf8')) as { prompt: string }).prompt).toBe('Save nothing.')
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
      ownership: { agent: ['a', 'b'], user: ['c'], autoUpdate: [], source: [] },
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

  it('names the skills synced from a git source as read-only and says to describe the change in the reply', () => {
    const prompt = buildReviewPrompt({
      template: '{ownership}',
      toolCalls: 1,
      library: '/lib',
      bodyLimit: 1,
      refsLimit: 1,
      ownership: { agent: [], user: [], autoUpdate: [], source: ['paper-orchestra', 'scholar-peer'] },
    })
    expect(prompt.split('\n').at(-1)).toBe('Synced from a git source, read-only: paper-orchestra, scholar-peer. Mishu pulls these from upstream and never pushes. Do not edit them. Describe the change you would make in your reply instead.')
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

describe('stored settings from an older version', () => {
  const OLDER_DEFAULT = `Review this session for anything worth keeping in the skill library. You have run {toolCalls} tool calls since the library last changed.

The skill library is {library}. Write only there. Each skill is a folder with a SKILL.md and optional references/<topic>.md files.

Act when you see any of these:
- The user corrected your approach, or the order you did things in. Put the correction into the skill that governs that kind of task, as a step or a pitfall.
- The user corrected your style, format, verbosity or language. That belongs in the skill body.
- A non-trivial technique, fix or debugging path came up that a later session would have to rediscover.
- A skill you loaded turned out wrong, incomplete or stale. Patch it.

Write to the earliest fit: patch the skill in play, patch the skill that owns the topic, add a references/<topic>.md plus a one-line pointer from its SKILL.md, and only then create a new skill. Name a new skill after the class of task, never after a ticket, an error string or today's job.

Do not record broken environments (a missing binary, an unset credential, a stale path), claims that a tool cannot do something, transient errors that a retry fixed, one-off stories, or attempts that did not work.

Size limits: a SKILL.md body may not exceed {bodyLimit} characters and a references file may not exceed {refsLimit}. A file already over its limit may only shrink. Edits past a limit are undone.

{ownership}

End with one short line saying what you saved, or that nothing was worth saving. Nothing worth saving is a valid answer.`

  async function started(prompt: string): Promise<Rig> {
    const dir = await tempDir()
    dirs.push(dir)
    await writeText(join(dir, 'skill-review', 'settings.json'), JSON.stringify({ prompt, threshold: 9 }))
    return rig(dir)
  }

  it('replaces an unedited older default prompt with the current default and keeps the other values', async () => {
    const r = await started(OLDER_DEFAULT)
    expect(r.review.settings().prompt).toBe(DEFAULT_PROMPT)
    expect(r.review.settings().threshold).toBe(9)
  })

  it('keeps a prompt the user edited', async () => {
    const r = await started(`${OLDER_DEFAULT}\nAlways answer in French.`)
    expect(r.review.settings().prompt).toBe(`${OLDER_DEFAULT}\nAlways answer in French.`)
  })

  it('has the rules of the user hook in the current default', () => {
    expect(DEFAULT_PROMPT).toContain('Be active.')
    expect(DEFAULT_PROMPT).toContain('Memory records who the user is. A skill records how this kind of task is done for them.')
    expect(DEFAULT_PROMPT).toContain('1. Patch a skill that was in play in this session.')
    expect(DEFAULT_PROMPT).toContain('If a retry worked, the retry is the lesson.')
    expect(DEFAULT_PROMPT).toContain('Never write dead ends up as guidance.')
  })
})
