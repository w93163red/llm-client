import { Readable, Writable } from 'node:stream'
import { ndJsonStream } from '@agentclientprotocol/sdk'
import { createFakeAgent } from './agent.ts'

const stateDir = process.env['MISHU_FAKE_AGENT_STATE_DIR']
const slowChunkMs = Number(process.env['MISHU_FAKE_AGENT_SLOW_CHUNK_MS'])
const profile = process.env['MISHU_FAKE_PROFILE']
const reviewPlanFile = process.env['MISHU_FAKE_REVIEW_PLAN']
const promptHook = process.env['MISHU_FAKE_PROMPT_HOOK']
const app = createFakeAgent({
  ...(stateDir ? { stateDir } : {}),
  fork: process.env['MISHU_FAKE_FORK'] === '1',
  ...(profile === 'codex' || profile === 'modes' ? { profile } : {}),
  ...(reviewPlanFile ? { reviewPlanFile } : {}),
  ...(promptHook ? { promptHook } : {}),
  reviewDelayMs: Number(process.env['MISHU_FAKE_REVIEW_DELAY_MS'] ?? 0),
  ...(Number.isFinite(slowChunkMs) && slowChunkMs > 0 ? { slowChunkMs } : {}),
  reviewSteps: Number(process.env['MISHU_FAKE_REVIEW_STEPS'] ?? 0),
  reviewRefuses: process.env['MISHU_FAKE_REVIEW_REFUSES'] === '1',
  images: process.env['MISHU_FAKE_NO_IMAGES'] !== '1',
  rejectImages: process.env['MISHU_FAKE_REJECT_IMAGES'] === '1',
  commands: process.env['MISHU_FAKE_COMMANDS'] === '1',
  additionalDirectories: process.env['MISHU_FAKE_ADDITIONAL_DIRS'] === '1',
  list: process.env['MISHU_FAKE_LIST'] === '1',
  loadSession: process.env['MISHU_FAKE_NO_LOAD'] !== '1',
  steering: process.env['MISHU_FAKE_NO_STEERING'] !== '1',
  steerAnswersIdle: process.env['MISHU_FAKE_STEER_ANSWERS_IDLE'] === '1',
  listPageSize: Number(process.env['MISHU_FAKE_LIST_PAGE'] ?? 0),
})
const connection = app.connect(ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)))
void connection.closed.then(() => {
  process.exit(0)
})
