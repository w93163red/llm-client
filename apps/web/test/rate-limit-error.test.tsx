import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ConfigOption } from '@mishu/protocol'
import type { SessionView } from '@mishu/protocol'
import { createMockApi } from '../src/api/mock.ts'
import { Conversation } from '../src/components/Conversation.tsx'
import { conversationReducer, initialConversation } from '../src/conversation/reducer.ts'
import type { ConversationState } from '../src/conversation/reducer.ts'
import { ApiProvider } from '../src/state/api-context.tsx'
import { eventStream, NOW, summary } from './fixtures.ts'

const ERROR =
  'rate limit exceeded: Request too large for gpt-6.1-sol in organization org-PLACEHOLDER on tokens per min (TPM): Limit 10000, Requested 18451.'

function stateFrom(bodies: Record<string, unknown>[]): ConversationState {
  const next = eventStream()
  return bodies.reduce<ConversationState>((state, body) => conversationReducer(state, { type: 'event', event: next(body) }), initialConversation)
}

const tpmTurn = [
  { kind: 'user', id: 'u1', text: 'test', images: [] },
  { kind: 'status', status: { state: 'running' } },
  { kind: 'assistant.delta', messageId: 'message-1', text: `Warning: Falling back from WebSockets to HTTPS transport. ${ERROR}\n\n` },
  { kind: 'assistant.delta', messageId: 'message-1', text: `${ERROR}\n\n` },
  { kind: 'assistant', messageId: 'message-1', text: `Warning: Falling back from WebSockets to HTTPS transport. ${ERROR}\n\n${ERROR}\n\n` },
  {
    kind: 'error',
    message: ERROR,
    source: 'agent',
    messageId: 'message-1',
    notices: ['Falling back from WebSockets to HTTPS transport.'],
    retry: { action: 'pick-model' },
  },
  { kind: 'status', status: { state: 'idle', stopReason: 'end_turn' } },
]

const session: SessionView = {
  ...summary('s', 'S', 'idle', { agent: 'codex' }),
  configOptions: [
    ConfigOption.parse({
      id: 'model', name: 'Model', category: 'model', source: 'config-option', type: 'select', currentValue: 'a',
      options: [{ value: 'a', name: 'A' }, { value: 'b', name: 'B' }],
    }),
  ],
}

function view(state: ConversationState, withModel = true) {
  return render(
    <ApiProvider api={createMockApi()}>
      <Conversation onOpenSubagent={() => undefined}
        session={withModel ? session : summary('s', 'S', 'idle', { agent: 'codex' })}
        state={state}
        now={NOW}
        childOf={() => undefined}
        onOpenShells={() => undefined}
        onSend={() => Promise.resolve()}
        onStop={() => undefined}
        onConfig={() => Promise.resolve()}
        onAnswer={() => Promise.resolve()}
      />
    </ApiProvider>,
  )
}

describe('a Codex tokens-per-minute failure', () => {
  it('shows the error once, with the transport warning as its own notice', () => {
    view(stateFrom(tpmTurn))

    expect(screen.getAllByTestId('error-row')).toHaveLength(1)
    expect(screen.getByTestId('error-row').textContent).toContain(ERROR)
    expect(screen.queryAllByTestId('assistant-text')).toHaveLength(0)
    expect(screen.getByTestId('notice-row').textContent).toBe('Falling back from WebSockets to HTTPS transport.')
    expect(screen.getByTestId('transcript').textContent.split('Requested 18451').length).toBe(2)
  })

  it('opens the model picker from the error', () => {
    view(stateFrom(tpmTurn))
    expect(screen.queryByTestId('config-menu-model')).toBeNull()

    fireEvent.click(screen.getByTestId('error-pick-model'))

    expect(screen.getByTestId('config-menu-model')).toBeTruthy()
  })

  it('offers no model button when the session has no model option', () => {
    view(stateFrom(tpmTurn), false)

    expect(screen.queryByTestId('error-pick-model')).toBeNull()
    expect(screen.getAllByTestId('error-row')).toHaveLength(1)
  })
})
