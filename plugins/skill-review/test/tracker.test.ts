import { describe, expect, it } from 'vitest'
import type { TranscriptEvent, TurnOutcome } from '@mishu/protocol'
import { SessionTracker } from '../src/tracker.ts'

const LIBRARY = '/home/ling/.mishu/skills'

function turn(tracker: SessionTracker, calls: number, outcome: TurnOutcome) {
  const events: TranscriptEvent[] = [
    ...Array.from({ length: calls }, (_, index): TranscriptEvent => ({ seq: index + 1, ts: '2026-11-11T00:00:00.000Z', kind: 'tool.start', toolCallId: `t${String(index)}`, title: 'Read', toolKind: 'read', rawInput: {} })),
    { seq: calls + 1, ts: '2026-11-11T00:00:01.000Z', kind: 'status', status: { state: 'idle', stopReason: outcome } },
  ]
  return events.map((event) => tracker.feed(event, { roots: [LIBRARY], threshold: 3, writingSkill: null })).at(-1)
}

describe('SessionTracker at a turn end', () => {
  it.each([['end_turn', 'due'], ['max_tokens', 'due'], ['cancelled', null], ['failed', null]] as const)('a turn with enough tool calls that ends %s signals %s', (outcome, signal) => {
    expect(turn(new SessionTracker(), 3, outcome)).toBe(signal)
  })
})

const ts = '2026-11-13T00:00:00.000Z'
const config = { roots: [LIBRARY], threshold: 3, writingSkill: 'paper-writing' }
const start = (title: string, toolKind: 'read' | 'edit' | 'execute', rawInput: unknown = {}): TranscriptEvent => ({ seq: 1, ts, kind: 'tool.start', toolCallId: 't', title, toolKind, rawInput })
const user = (text: string): TranscriptEvent => ({ seq: 1, ts, kind: 'user', id: 'u', text, images: [] })

describe('SessionTracker.academicWriting', () => {
  it.each([
    ['a .tex edit', start('Edit main.tex', 'edit', { file_path: '/p/main.tex' })],
    ['a .bib edit', start('Write refs.bib', 'edit')],
    ['a tool call that names the writing skill', start('Skill', 'other' as 'read', { skill: 'paper-writing' })],
    ['a read of the skill file', start('Read /home/ling/.claude/skills/paper-writing/SKILL.md', 'read')],
    ['a user message that asks for the skill', user('please /paper-writing the intro')],
    ['a user message that asks for it the Codex way', user('$paper-writing fix the abstract')],
  ])('turns on for %s', (_label, event) => {
    const tracker = new SessionTracker()
    tracker.feed(event, config)
    expect(tracker.academicWriting).toBe(true)
  })

  it.each([
    ['a read of a .tex file', start('Read main.tex', 'read')],
    ['a file called notes.texture.md', start('Edit notes.texture.md', 'edit')],
    ['a user message that only mentions the words', user('write a paper-writing tool in rust')],
    ['an ordinary command', start('npm test', 'execute')],
  ])('stays off for %s', (_label, event) => {
    const tracker = new SessionTracker()
    tracker.feed(event, config)
    expect(tracker.academicWriting).toBe(false)
  })

  it('does not look for the skill name when none is set, but still sees a .tex edit', () => {
    const tracker = new SessionTracker()
    tracker.feed(start('Read /s/paper-writing/SKILL.md', 'read'), { ...config, writingSkill: null })
    expect(tracker.academicWriting).toBe(false)
    tracker.feed(start('Edit main.tex', 'edit'), { ...config, writingSkill: null })
    expect(tracker.academicWriting).toBe(true)
  })

  it('does not turn on inside a review turn', () => {
    const tracker = new SessionTracker()
    tracker.feed({ seq: 1, ts, kind: 'user', id: 'r', text: 'Skill review (automatic)', images: [], origin: 'skill-review' }, config)
    tracker.feed(start('Edit main.tex', 'edit'), config)
    expect(tracker.academicWriting).toBe(false)
  })
})

describe('SessionTracker skill writes', () => {
  it('resets the count for a write under an adopted folder or an agent folder, not only the library', () => {
    const roots = [LIBRARY, '/home/ling/.claude/skills', '/home/ling/.zcode/skills/paper-writing']
    for (const path of ['/home/ling/.claude/skills/x/SKILL.md', '/home/ling/.zcode/skills/paper-writing/author_profile/voice.md', `${LIBRARY}/y/SKILL.md`]) {
      const tracker = new SessionTracker()
      tracker.feed(start('Read', 'read'), { roots, threshold: 3, writingSkill: null })
      tracker.feed(start(`Write ${path}`, 'edit'), { roots, threshold: 3, writingSkill: null })
      expect(tracker.count).toBe(0)
    }
  })

  it('does not reset for a write beside the folder', () => {
    const tracker = new SessionTracker()
    tracker.feed(start('Write /home/ling/.zcode/skills/paper-writing-notes/a.md', 'edit'), { roots: ['/home/ling/.zcode/skills/paper-writing'], threshold: 3, writingSkill: null })
    expect(tracker.count).toBe(1)
  })
})
