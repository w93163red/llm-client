import { Readable, Writable } from 'node:stream'
import { ndJsonStream } from '@agentclientprotocol/sdk'
import { createFakeAgent } from './agent.ts'

const stateDir = process.env['MISHU_FAKE_AGENT_STATE_DIR']
const app = createFakeAgent(stateDir ? { stateDir } : {})
const connection = app.connect(ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)))
void connection.closed.then(() => {
  process.exit(0)
})
