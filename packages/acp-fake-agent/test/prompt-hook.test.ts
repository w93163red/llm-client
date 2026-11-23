import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Writable } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import { client, methods, ndJsonStream } from '@agentclientprotocol/sdk'
import type { SessionUpdate } from '@agentclientprotocol/sdk'
import { FAKE_AGENT_ENTRY, PROMPT_HOOK_PASS } from '@mishu/acp-fake-agent'

const scratch = join(import.meta.dirname, '..', '..', '..', '.scratch')
const children: ChildProcess[] = []
const dirs: string[] = []

const HOOK = `
let text = ''
process.stdin.on('data', (chunk) => { text += chunk })
process.stdin.on('end', () => {
  if (text.includes('not mine')) process.exit(${String(PROMPT_HOOK_PASS)})
  if (text.includes('broken')) { process.stderr.write('no artifact'); process.exit(2) }
  process.stdout.write('hook in ' + process.cwd() + ' got ' + text + '\\n')
})
`

async function start() {
  await mkdir(scratch, { recursive: true })
  const dir = await realpath(await mkdtemp(join(scratch, 'fake-hook-')))
  dirs.push(dir)
  const hook = join(dir, 'hook.mjs')
  await writeFile(hook, HOOK)
  const child = spawn(process.execPath, [FAKE_AGENT_ENTRY], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, MISHU_FAKE_PROMPT_HOOK: hook } })
  children.push(child)
  const updates: SessionUpdate[] = []
  const connection = client({ name: 'test' })
    .onNotification(methods.client.session.update, ({ params }) => {
      updates.push(params.update)
    })
    .connect(ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout)))
  await connection.agent.request(methods.agent.initialize, { protocolVersion: 1 })
  const { sessionId } = await connection.agent.request(methods.agent.session.new, { cwd: dir, mcpServers: [] })
  const reply = async (text: string) => {
    updates.length = 0
    const { stopReason } = await connection.agent.request(methods.agent.session.prompt, { sessionId, prompt: [{ type: 'text', text }] })
    const said = updates.flatMap((u) => (u.sessionUpdate === 'agent_message_chunk' && u.content.type === 'text' ? [u.content.text] : [])).join('')
    return { stopReason, said }
  }
  return { dir, reply }
}

afterEach(async () => {
  for (const child of children.splice(0)) child.kill()
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('fake agent prompt hook', () => {
  it('answers with the hook output, run in the session folder with the prompt on stdin', async () => {
    const { dir, reply } = await start()

    expect(await reply('write the review')).toEqual({ stopReason: 'end_turn', said: `hook in ${dir} got write the review` })
  })

  it('passes the prompt to the built-in flows when the hook exits with the pass code', async () => {
    const { reply } = await start()

    expect(await reply('not mine: pong')).toEqual({ stopReason: 'end_turn', said: 'pong' })
  })

  it('reports a hook that exits with another code, with its stderr', async () => {
    const { reply } = await start()

    expect(await reply('broken')).toEqual({ stopReason: 'end_turn', said: 'prompt hook exit 2: no artifact' })
  })
})
