import { readFileSync } from 'node:fs'
import { TranscriptEvent } from '@mishu/protocol'
import { isRunning, tools } from '../../../../apps/web/src/conversation/derive.ts'
import { conversationReducer, initialConversation } from '../../../../apps/web/src/conversation/reducer.ts'
import type { ConversationAction, ConversationState } from '../../../../apps/web/src/conversation/reducer.ts'

const path = process.argv[2]
if (path === undefined) {
  console.error('usage: node fold-sse.ts <sse transcript saved by verify-mishu-server sse.sh>')
  process.exit(2)
}

function actionOf(frame: string): ConversationAction | null {
  const lines = frame.split('\n')
  const name = lines.find((line) => line.startsWith('event: '))?.slice('event: '.length) ?? 'message'
  const data = lines.filter((line) => line.startsWith('data: ')).map((line) => line.slice('data: '.length)).join('\n')
  if (name === 'reset') return { type: 'reset' }
  if (name === 'synced') return { type: 'synced' }
  if (data === '') return null
  return { type: 'event', event: TranscriptEvent.parse(JSON.parse(data)) }
}

const actions = readFileSync(path, 'utf8').split('\n\n').map(actionOf).filter((action) => action !== null)
const state = actions.reduce<ConversationState>(conversationReducer, initialConversation)
const report = {
  frames: actions.length,
  lastSeq: state.lastSeq,
  synced: state.synced,
  run: state.run,
  streaming: state.blocks.flatMap((b) => ((b.type === 'assistant' || b.type === 'reasoning') && b.streaming ? [b.messageId] : [])),
  runningTools: tools(state.blocks).filter(isRunning).map((tool) => `${tool.toolCallId} ${tool.status}`),
  blocks: state.blocks.map((b) => b.type),
  pendingPermissions: state.permissions.map((p) => p.requestId),
}
console.log(JSON.stringify(report, null, 2))
