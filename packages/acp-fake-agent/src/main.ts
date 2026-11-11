import { Readable, Writable } from 'node:stream'
import { ndJsonStream } from '@agentclientprotocol/sdk'
import { createFakeAgent } from './agent.ts'

const stateDir = process.env['MISHU_FAKE_AGENT_STATE_DIR']
const slowChunkMs = Number(process.env['MISHU_FAKE_AGENT_SLOW_CHUNK_MS'])
const app = createFakeAgent({ ...(stateDir ? { stateDir } : {}), ...(Number.isFinite(slowChunkMs) && slowChunkMs > 0 ? { slowChunkMs } : {}) })
const connection = app.connect(ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)))
void connection.closed.then(() => {
  process.exit(0)
})
