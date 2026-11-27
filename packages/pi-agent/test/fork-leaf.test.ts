import type { SessionEntry } from '@earendil-works/pi-coding-agent'
import { describe, expect, it } from 'vitest'
import { forkLeaf } from '../src/fork.ts'
import { PiForkPointMissing } from '../src/pi.ts'

const entry = (id: string, role: 'user' | 'assistant' | 'toolResult', content: readonly unknown[] = []): SessionEntry => ({ type: 'message', id, message: { role, content } }) as unknown as SessionEntry

const branch: readonly SessionEntry[] = [
  entry('u1', 'user'),
  entry('a1', 'assistant', [{ type: 'text' }, { type: 'toolCall' }]),
  entry('r1', 'toolResult'),
  entry('a2', 'assistant', [{ type: 'text' }]),
  entry('u2', 'user'),
  entry('a3', 'assistant', [{ type: 'thinking' }, { type: 'text' }]),
]

describe('forkLeaf', () => {
  it('cuts at the last entry of the turn that holds the message, so the tool result of that turn is kept', () => {
    expect(forkLeaf(branch, { ordinal: 0, index: 0, thought: false })).toBe('a2')
    expect(forkLeaf(branch, { ordinal: 1, index: 0, thought: false })).toBe('a2')
  })

  it('cuts at the end of the branch for a message in the last turn', () => {
    expect(forkLeaf(branch, { ordinal: 2, index: 1, thought: false })).toBe('a3')
    expect(forkLeaf(branch, { ordinal: 2, index: 0, thought: true })).toBe('a3')
  })

  it('counts assistant messages only, and needs the block to be of the kind the id names', () => {
    expect(() => forkLeaf(branch, { ordinal: 3, index: 0, thought: false })).toThrow(PiForkPointMissing)
    expect(() => forkLeaf(branch, { ordinal: 0, index: 1, thought: false })).toThrow(PiForkPointMissing)
    expect(() => forkLeaf(branch, { ordinal: 2, index: 0, thought: false })).toThrow(PiForkPointMissing)
  })
})
