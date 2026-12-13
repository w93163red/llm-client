import { readFileSync } from 'node:fs'
import { TranscriptEvent } from '@mishu/protocol'
import { isRunning, tools } from '../../../../apps/web/src/conversation/derive.ts'
import { viewOfEvents } from '../../../../apps/web/src/conversation/event-view.ts'

const path = process.argv[2]
if (path === undefined) {
  console.error('usage: node fold-sse.ts <sse transcript saved by verify-mishu-server sse.sh>')
  process.exit(2)
}

interface Folded {
  events: TranscriptEvent[]
  synced: boolean
  frames: number
}

function fold(frames: readonly string[]): Folded {
  const folded: Folded = { events: [], synced: false, frames: 0 }
  for (const frame of frames) {
    const lines = frame.split('\n')
    const name = lines.find((line) => line.startsWith('event: '))?.slice('event: '.length) ?? 'message'
    const data = lines.filter((line) => line.startsWith('data: ')).map((line) => line.slice('data: '.length)).join('\n')
    if (name === 'reset') {
      folded.events = []
      folded.synced = false
    } else if (name === 'synced') folded.synced = true
    else if (data === '') continue
    else folded.events.push(TranscriptEvent.parse(JSON.parse(data)))
    folded.frames += 1
  }
  return folded
}

const { events, synced, frames } = fold(readFileSync(path, 'utf8').split('\n\n'))
const view = viewOfEvents(events, { attachmentUrl: (id) => `/attachments/${id}` })
const report = {
  frames,
  lastSeq: view.lastSeq,
  synced,
  run: view.run,
  streaming: view.items.flatMap((item) => ((item.type === 'assistant' || item.type === 'reasoning') && item.streaming ? [item.messageId] : [])),
  runningTools: tools(view.items).filter(isRunning).map((tool) => `${tool.toolCallId} ${tool.status}`),
  items: view.items.map((item) => item.type),
  pendingPermissions: view.permissions.map((p) => p.requestId),
}
console.log(JSON.stringify(report, null, 2))
