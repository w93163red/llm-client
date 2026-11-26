import type { ContentBlock, SessionUpdate, ToolCallContent } from '@agentclientprotocol/sdk'
import type { PiMessage } from './pi.ts'
import { messageId, thoughtId } from './turn.ts'
import { describeTool, outputOf } from './tools.ts'

const NO_FILES = { read: () => undefined }

type UserContent = Extract<PiMessage, { role: 'user' }>['content']

function userBlocks(content: UserContent): ContentBlock[] {
  if (typeof content === 'string') return content === '' ? [] : [{ type: 'text', text: content }]
  return content.map((block): ContentBlock => (block.type === 'text' ? { type: 'text', text: block.text } : { type: 'image', data: block.data, mimeType: block.mimeType }))
}

// The saved session as the updates a live turn would have sent. A written file's earlier text is gone, so a write replays without its diff.
export function replayUpdates(history: readonly PiMessage[], cwd: string): SessionUpdate[] {
  const out: SessionUpdate[] = []
  let ordinal = -1
  let users = 0
  const edits = new Map<string, ToolCallContent[]>()
  for (const message of history) {
    if (message.role === 'user') {
      const id = `pi-user-${String(users++)}`
      for (const content of userBlocks(message.content)) out.push({ sessionUpdate: 'user_message_chunk', messageId: id, content })
    } else if (message.role === 'assistant') {
      ordinal += 1
      message.content.forEach((block, index) => {
        if (block.type === 'text' && block.text !== '') out.push({ sessionUpdate: 'agent_message_chunk', messageId: messageId(ordinal, index), content: { type: 'text', text: block.text } })
        else if (block.type === 'thinking' && block.thinking !== '' && block.redacted !== true) {
          out.push({ sessionUpdate: 'agent_thought_chunk', messageId: thoughtId(ordinal, index), content: { type: 'text', text: block.thinking } })
        } else if (block.type === 'toolCall') {
          const { title, kind, content } = describeTool({ id: block.id, name: block.name, input: block.arguments }, cwd, NO_FILES)
          edits.set(block.id, content)
          out.push({ sessionUpdate: 'tool_call', toolCallId: block.id, title, kind, status: 'in_progress', rawInput: block.arguments })
        }
      })
    } else if (message.role === 'toolResult') {
      const output = outputOf({ content: message.content })
      const shown = message.isError ? [] : (edits.get(message.toolCallId) ?? [])
      out.push({ sessionUpdate: 'tool_call_update', toolCallId: message.toolCallId, status: message.isError ? 'failed' : 'completed', content: [...shown, ...output.content], rawOutput: output.text })
    }
  }
  return out
}

export function assistantCount(history: readonly PiMessage[]): number {
  return history.filter((message) => message.role === 'assistant').length
}
