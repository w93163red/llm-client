import { render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { act } from 'react'
import { describe, expect, it } from 'vitest'
import type { ReviewLogEntry } from '../src/api/skill-review.ts'
import { Transcript } from '../src/components/Transcript.tsx'
import { SkillsPageProvider } from '../src/state/skills-page.tsx'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import type { ConversationState } from '../src/conversation/reducer.ts'
import { reviewLine, withReviews } from '../src/conversation/reviews.ts'
import { parseHash, parseSettingsHash, settingsHash, useRoute } from '../src/state/route.ts'
import { NOW } from './fixtures.ts'
import { TranscriptEvent } from '@mishu/protocol'

const at = (second: number) => new Date(Date.parse('2026-11-10T12:00:00.000Z') + second * 1000).toISOString()

function replay(bodies: readonly (Record<string, unknown> & { second: number })[]): ConversationState {
  return bodies.reduce<ConversationState>((state, { second, ...body }, seq) => conversationReducer(state, { type: 'event', event: TranscriptEvent.parse({ seq, ts: at(second), ...body }) }), initialConversation)
}

const TWO_TURNS = replay([
  { second: 0, kind: 'user', id: 'u1', text: 'first', images: [] },
  { second: 1, kind: 'status', status: { state: 'running' } },
  { second: 2, kind: 'assistant', messageId: 'a1', text: 'one done' },
  { second: 3, kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } },
  { second: 20, kind: 'user', id: 'u2', text: 'second', images: [] },
  { second: 21, kind: 'status', status: { state: 'running' } },
  { second: 22, kind: 'assistant', messageId: 'a2', text: 'two done' },
])

function entry(over: Partial<ReviewLogEntry> & { second: number }): ReviewLogEntry {
  const { second, ...rest } = over
  return {
    id: `r-${String(second)}`,
    at: at(second),
    session: 'main',
    agent: 'claude',
    title: 'Fix flaky retry test',
    toolCalls: 17,
    style: 'fork',
    outcome: { kind: 'patched', skills: ['vitest-fake-timers'] },
    line: 'Skill review: patched vitest-fake-timers',
    reply: '',
    ...rest,
  }
}

describe('withReviews', () => {
  it('puts a review that ended during the next turn after the turn that ended before it', () => {
    const timeline = withReviews(TWO_TURNS.blocks, TWO_TURNS.turnEnds, [entry({ second: 21 })])
    expect(timeline.map((block) => (block.type === 'review' ? 'review' : block.type))).toEqual(['user', 'assistant', 'review', 'user', 'assistant'])
  })

  it('puts every review after the last finished turn while the next turn runs, sorted by time', () => {
    const timeline = withReviews(TWO_TURNS.blocks, TWO_TURNS.turnEnds, [entry({ second: 40 }), entry({ second: 10 })])
    expect(timeline.map((block) => (block.type === 'review' ? `review@${block.entry.id}` : block.type))).toEqual(['user', 'assistant', 'review@r-10', 'review@r-40', 'user', 'assistant'])
  })

  it('appends a review that has no finished turn before it', () => {
    expect(withReviews(TWO_TURNS.blocks, TWO_TURNS.turnEnds, [entry({ second: -5 })]).map((block) => block.type)).toEqual(['user', 'assistant', 'user', 'assistant', 'review'])
  })
})

describe('reviewLine', () => {
  it('splits the stored line into text and the skills it names', () => {
    expect(reviewLine(entry({ second: 1, outcome: { kind: 'patched', skills: ['a', 'b'] }, line: 'Skill review: patched a, b' }))).toEqual({ prefix: 'Skill review: patched ', skills: ['a', 'b'] })
    expect(reviewLine(entry({ second: 1, outcome: { kind: 'nothing', skills: [] }, line: 'Skill review: nothing saved' }))).toEqual({ prefix: 'Skill review: nothing saved', skills: [] })
  })
})

describe('Transcript review rows', () => {
  it('shows "Skill review: patched <skill>" linking to the skill in Settings, between the turns', () => {
    render(
      <SkillsPageProvider page="skills">
        <Transcript onOpenSubagent={() => undefined} state={TWO_TURNS} agent="claude" now={NOW} reviews={[entry({ second: 21 })]} onOpenShells={() => undefined} />
      </SkillsPageProvider>,
    )
    const row = screen.getByTestId('review-row')
    expect(row.textContent).toBe('Skill review: patched vitest-fake-timers')
    expect(within(row).getByRole('link', { name: 'vitest-fake-timers' }).getAttribute('href')).toBe('#/settings/skills/vitest-fake-timers')
    const texts = [...screen.getByTestId('transcript').querySelectorAll('[data-testid="user-bubble"], [data-testid="review-row"]')].map((node) => node.textContent)
    expect(texts).toEqual(['first', 'Skill review: patched vitest-fake-timers', 'second'])
  })

  it('shows the created variant and a plain row for a review that saved nothing', () => {
    render(
      <Transcript onOpenSubagent={() => undefined}
        state={TWO_TURNS}
        agent="claude"
        now={NOW}
        reviews={[
          entry({ second: 10, outcome: { kind: 'saved', skills: ['new-skill'] }, line: 'Skill review: saved new-skill' }),
          entry({ second: 15, outcome: { kind: 'nothing', skills: [] }, line: 'Skill review: nothing saved' }),
        ]}
        onOpenShells={() => undefined}
      />,
    )
    const rows = screen.getAllByTestId('review-row')
    expect(rows.map((row) => row.textContent)).toEqual(['Skill review: saved new-skill', 'Skill review: nothing saved'])
    expect(within(rows[1] as HTMLElement).queryByRole('link')).toBeNull()
  })

  it('names a skill without a link while no plugin offers a skills page', () => {
    render(<Transcript onOpenSubagent={() => undefined} state={TWO_TURNS} agent="claude" now={NOW} reviews={[entry({ second: 21 })]} onOpenShells={() => undefined} />)
    const row = screen.getByTestId('review-row')
    expect(row.textContent).toBe('Skill review: patched vitest-fake-timers')
    expect(within(row).queryByRole('link')).toBeNull()
  })

  it('shows an inline review turn as a quiet marker, not as a message from the user', () => {
    const state = replay([
      { second: 0, kind: 'user', id: 'u1', text: 'Skill review (automatic)', images: [], origin: 'skill-review' },
      { second: 1, kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } },
    ])
    render(<Transcript onOpenSubagent={() => undefined} state={state} agent="claude" now={NOW} onOpenShells={() => undefined} />)
    expect(screen.getByTestId('review-marker').textContent).toBe('Skill review (automatic)')
    expect(screen.queryByTestId('user-bubble')).toBeNull()
  })

  it('shows a user message that merely has the review text as a normal bubble', () => {
    const state = replay([{ second: 0, kind: 'user', id: 'u1', text: 'Skill review (automatic)', images: [] }])
    render(<Transcript onOpenSubagent={() => undefined} state={state} agent="claude" now={NOW} onOpenShells={() => undefined} />)
    expect(screen.getByTestId('user-bubble').textContent).toBe('Skill review (automatic)')
    expect(screen.queryByTestId('review-marker')).toBeNull()
  })
})

describe('settings routes', () => {
  it('builds and parses settings hashes and leaves session routes alone', () => {
    expect(settingsHash('skills')).toBe('#/settings/skills')
    expect(settingsHash('skills', 'dot files')).toBe('#/settings/skills/dot%20files')
    expect(parseSettingsHash('#/settings/skills/dot%20files')).toEqual({ page: 'skills', skill: 'dot files' })
    expect(parseSettingsHash('#/settings')).toEqual({ page: null, skill: null })
    expect(parseSettingsHash('#/sessions/a')).toBeNull()
    expect(parseHash('#/settings/skills')).toEqual({ kind: 'none' })
  })

  it('keeps the session route under the open settings and returns to it on close', async () => {
    window.location.hash = '#/sessions/a'
    const { result } = renderHook(() => useRoute())
    expect(result.current.route).toEqual({ kind: 'session', id: 'a' })
    expect(result.current.settings).toBeNull()

    act(() => { result.current.openSettings() })
    await waitFor(() => { expect(result.current.settings).toEqual({ page: null, skill: null }) })
    expect(result.current.route).toEqual({ kind: 'session', id: 'a' })

    act(() => { window.location.hash = settingsHash('skills', 'dotfiles') })
    await waitFor(() => { expect(result.current.settings).toEqual({ page: 'skills', skill: 'dotfiles' }) })

    act(() => { result.current.closeSettings() })
    await waitFor(() => { expect(result.current.settings).toBeNull() })
    expect(window.location.hash).toBe('#/sessions/a')
    expect(result.current.route).toEqual({ kind: 'session', id: 'a' })
  })
})
