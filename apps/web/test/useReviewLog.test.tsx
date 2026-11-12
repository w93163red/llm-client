import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { Api } from '../src/api/client.ts'
import { createMockApi } from '../src/api/mock.ts'
import type { ReviewLogEntry, SkillReviewFrame } from '../src/api/skill-review.ts'
import { useReviewLog } from '../src/state/useReviewLog.ts'

const entry = (id: string, session: string): ReviewLogEntry => ({
  id,
  at: '2026-01-01T00:00:00.000Z',
  session,
  agent: 'claude',
  title: 'work',
  toolCalls: 3,
  style: 'inline',
  outcome: { kind: 'saved', skills: ['a'] },
  line: 'Skill review: saved a',
  reply: '',
})

function pushed() {
  const watchers = new Set<(frame: SkillReviewFrame) => void>()
  const base = createMockApi()
  const api: Api = {
    ...base,
    skillReview: {
      ...base.skillReview,
      watch: (handlers) => {
        const send = (frame: SkillReviewFrame) => { handlers.onState(frame) }
        watchers.add(send)
        return () => { watchers.delete(send) }
      },
    },
  }
  const frame = base.skillReview
  return { api, send: async (log: ReviewLogEntry[] | null) => { const first = await new Promise<NonNullable<SkillReviewFrame>>((resolve) => { const stop = frame.watch({ onState: (f) => { stop(); resolve(f as NonNullable<SkillReviewFrame>) }, onProblem: () => undefined }) }); for (const watcher of watchers) watcher(log === null ? null : { ...first, log }) } }
}

describe('useReviewLog', () => {
  it('returns only the reviews of the session, as the frame changes, and nothing for no session or no plugin', async () => {
    const { api, send } = pushed()
    const mine = renderHook(() => useReviewLog(api, 's1'))
    const none = renderHook(() => useReviewLog(api, null))
    expect(mine.result.current).toEqual([])
    await act(async () => { await send([entry('r1', 's1'), entry('r2', 's2'), entry('r3', 's1')]) })
    expect(mine.result.current.map((e) => e.id)).toEqual(['r1', 'r3'])
    expect(none.result.current).toEqual([])
    await act(async () => { await send([entry('r2', 's2')]) })
    expect(mine.result.current).toEqual([])
    await act(async () => { await send(null) })
    expect(mine.result.current).toEqual([])
  })
})
