import { act, cleanup, render } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { useChatConversation } from '../src/conversation/use-chat-conversation.ts'
import type { ConversationState } from '../src/conversation/reducer.ts'
import { ApiProvider } from '../src/state/api-context.tsx'
import { tick } from './chat-harness.ts'
import { chatApi, replayed } from './conversation-harness.tsx'
import { logOf } from './chat-harness.ts'

afterEach(cleanup)

function probe(states: ConversationState[]) {
  return function Probe({ id }: { id: string }) {
    const state = useChatConversation(id)
    useEffect(() => { states.push(state) })
    return null
  }
}

const turn = [
  { kind: 'user', id: 'u1', text: 'please fail', images: [] },
  { kind: 'status', status: { state: 'running' } },
  { kind: 'error', message: 'Invalid request', source: 'prompt' },
  { kind: 'status', status: { state: 'idle', stopReason: 'failed' } },
]

describe('the conversation drawn from the Chat while a turn ends', () => {
  it('shows the user message, the run state and the error that ended the turn together', async () => {
    const { server, api } = chatApi()
    const states: ConversationState[] = []
    const Probe = probe(states)
    render(<ApiProvider api={api}><Probe id="s1" /></ApiProvider>)
    await replayed(server, [])
    states.length = 0
    await act(async () => {
      for (const event of logOf(turn, 0)) server.push(event)
      await tick()
      await tick()
    })
    const halfWay = states.filter((state) => state.blocks.length > 0 && state.blocks.at(-1)?.type !== 'error')
    expect(halfWay.map((state) => [state.run.state, state.blocks.map((block) => block.type)])).toEqual([])
    const last = states.at(-1)
    expect(last?.run.state).toBe('idle')
    expect(last?.blocks.map((block) => block.type)).toEqual(['user', 'error'])
    expect(last?.blocks.at(-1)).toMatchObject({ type: 'error', endedTurn: true })
  })

  it('never shows the messages of the session that was open before when another one opens', async () => {
    const { server, api } = chatApi()
    const states: ConversationState[] = []
    const Probe = probe(states)
    const view = render(<ApiProvider api={api}><Probe id="first" /></ApiProvider>)
    await replayed(server, [{ kind: 'user', id: 'u1', text: 'from the first session', images: [] }])
    expect(states.at(-1)?.blocks).toHaveLength(1)
    states.length = 0
    await act(async () => { view.rerender(<ApiProvider api={api}><Probe id="second" /></ApiProvider>) })
    expect(states.length).toBeGreaterThan(0)
    expect(states.flatMap((state) => state.blocks)).toEqual([])
  })
})
