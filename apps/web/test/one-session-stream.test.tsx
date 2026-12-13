import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useChatConversation } from '../src/conversation/use-chat-conversation.ts'
import { ApiProvider } from '../src/state/api-context.tsx'
import { chatApi } from './conversation-harness.tsx'

afterEach(cleanup)

function Reader({ id }: { id: string }) {
  useChatConversation(id)
  return null
}

describe('the event streams of an open session', () => {
  it('opens one stream for the shell, the transcript and a subagent session reading the same session', () => {
    const { server, api } = chatApi()
    render(<ApiProvider api={api}><Reader id="s1" /><Reader id="s1" /><Reader id="s1" /></ApiProvider>)
    expect(server.opened).toEqual([undefined])
  })

  it('closes the stream with the last reader and keeps it for the readers that stay', () => {
    const { server, api } = chatApi()
    const view = render(<ApiProvider api={api}><Reader id="s1" /><Reader id="s1" /></ApiProvider>)
    view.rerender(<ApiProvider api={api}><Reader id="s1" /></ApiProvider>)
    expect(server.closes()).toBe(0)
    view.unmount()
    expect(server.closes()).toBe(1)
  })
})
