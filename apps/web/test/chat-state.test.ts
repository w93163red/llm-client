import { describe, expect, it } from 'vitest'
import { MishuChatState, shareParts } from '../src/chat/state.ts'
import type { MishuMessage } from '../src/chat/types.ts'

const reply = (parts: MishuMessage['parts']): MishuMessage => ({ id: 'a1', role: 'assistant', parts })

describe('the Chat state', () => {
  it('keeps the object of every part that did not change, and replaces the one that did', () => {
    const before = reply([{ type: 'text', text: 'one', state: 'done' }, { type: 'text', text: 'tw', state: 'streaming' }])
    const first = shareParts(undefined, before)
    const after = shareParts(first, reply([{ type: 'text', text: 'one', state: 'done' }, { type: 'text', text: 'two', state: 'streaming' }]))
    expect(after).not.toBe(first)
    expect(after.parts[0]).toBe(first.parts[0])
    expect(after.parts[1]).not.toBe(first.parts[1])
    expect(after.parts[1]).toEqual({ type: 'text', text: 'two', state: 'streaming' })
  })

  it('returns the very same message when nothing changed', () => {
    const first = shareParts(undefined, reply([{ type: 'text', text: 'one', state: 'done' }]))
    expect(shareParts(first, reply([{ type: 'text', text: 'one', state: 'done' }]))).toBe(first)
  })

  it('notices a change to the message the SDK keeps mutating in place after it was pushed', () => {
    const state = new MishuChatState()
    let notified = 0
    state.onMessages(() => { notified += 1 })
    const streaming = reply([{ type: 'text', text: 'a', state: 'streaming' }])
    state.pushMessage(streaming)
    const pushed = state.messages[0]
    const part = streaming.parts[0]
    if (part?.type === 'text') part.text = 'ab'
    state.replaceMessage(0, streaming)
    expect(notified).toBe(2)
    expect(state.messages[0]).not.toBe(pushed)
    expect(state.messages[0]?.parts[0]).toMatchObject({ text: 'ab' })
    expect(pushed?.parts[0]).toMatchObject({ text: 'a' })
  })

  it('does not notify when a write changes nothing', () => {
    const state = new MishuChatState()
    state.pushMessage(reply([{ type: 'text', text: 'a', state: 'done' }]))
    let notified = 0
    state.onMessages(() => { notified += 1 })
    state.replaceMessage(0, reply([{ type: 'text', text: 'a', state: 'done' }]))
    expect(notified).toBe(0)
  })

  it('tells each kind of subscriber when its part of the state changes, and stops after it unsubscribes', () => {
    const state = new MishuChatState()
    const calls: string[] = []
    const stops = [state.onStatus(() => { calls.push('status') }), state.onError(() => { calls.push('error') }), state.onQueue(() => { calls.push('queue') })]
    state.status = 'streaming'
    state.error = new Error('x')
    state.experimental_queuedMessages = []
    for (const stop of stops) stop()
    state.status = 'ready'
    expect(calls).toEqual(['status', 'error', 'queue'])
  })
})
