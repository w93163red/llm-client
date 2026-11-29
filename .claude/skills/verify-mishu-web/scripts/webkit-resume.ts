import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readRunInfo } from './scenario.ts'
import { withOwnServer } from './plugins.ts'

const WIDTH = 1440
const HEIGHT = 900
const GRACE_WAIT_MS = 12_000
const ARRIVED_WAIT_MS = 1500
const RESTART_WINDOW_MS = 12_000
const ARRIVAL_WAIT_MS = 4000
const FILL_ROUNDS = 4
const SCROLL_TOLERANCE_PX = 2
const FILLER = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor '.repeat(9)
const TRANSCRIPT = '[data-testid="transcript"]'
const CLOSED_TERMINAL = '[data-testid="tool-row"] button[aria-expanded="false"]:has([title="Run ls"])'

const [runDir] = process.argv.slice(2)
if (runDir === undefined) {
  console.error('usage: webkit-resume.ts <real-or-built-run-dir>')
  process.exit(2)
}
const info = readRunInfo(runDir)
if (info.mode === 'mock') {
  console.error('webkit-resume.ts needs a real or built run')
  process.exit(2)
}

const dir = join(runDir, 'webkit-resume')
mkdirSync(dir, { recursive: true })
const helper = join(dir, 'webkit-menu')
const compile = spawnSync('swiftc', ['-O', join(import.meta.dirname, 'webkit-menu.swift'), '-o', helper], { encoding: 'utf8' })
if (compile.status !== 0) {
  console.error(compile.stderr)
  process.exit(2)
}

const results: { label: string; ok: boolean; detail?: unknown }[] = []
const check = (label: string, ok: boolean, detail?: unknown) => {
  results.push({ label, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  webkit-resume: ${label}${ok ? '' : ` (${JSON.stringify(detail)})`}`)
}

const sleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })
const COUNT = (testid: string) => `document.querySelectorAll('[data-testid="${testid}"]').length`
const SNAPSHOT = `({ users: ${COUNT('user-bubble')}, assistants: ${COUNT('assistant-text')}, tools: ${COUNT('tool-row')}, top: document.querySelector('${TRANSCRIPT}').scrollTop, rowKept: window.__row.isConnected, terminalKept: window.__terminal.isConnected, echoes: [...document.querySelectorAll('[data-testid="assistant-text"]')].filter((e) => e.textContent === 'echo: while hidden').length })`
const visibility = (state: 'hidden' | 'visible') => `(Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => '${state}' }), document.dispatchEvent(new Event('visibilitychange')), true)`

interface Counts {
  readonly users: number
  readonly assistants: number
  readonly tools: number
  readonly top: number
  readonly rowKept: boolean
  readonly terminalKept: boolean
  readonly echoes: number
}

function drive(url: string, steps: readonly string[], onLine: (label: string) => Promise<void>): Promise<Map<string, unknown>> {
  return new Promise((resolve, reject) => {
    const child = spawn(helper, [url, String(WIDTH), String(HEIGHT), CLOSED_TERMINAL, ...steps], { stdio: ['ignore', 'pipe', 'pipe'] })
    const got = new Map<string, unknown>()
    let pending = ''
    let errors = ''
    let chain = Promise.resolve()
    child.stdout.on('data', (chunk: Buffer) => {
      pending += chunk.toString()
      for (let newline = pending.indexOf('\n'); newline >= 0; newline = pending.indexOf('\n')) {
        const line = pending.slice(0, newline)
        pending = pending.slice(newline + 1)
        const eq = line.indexOf('=')
        if (eq <= 0) continue
        const label = line.slice(0, eq)
        got.set(label, JSON.parse(line.slice(eq + 1)))
        chain = chain.then(() => onLine(label))
      }
    })
    child.stderr.on('data', (chunk: Buffer) => { errors += chunk.toString() })
    const timer = setTimeout(() => { child.kill() }, 180_000)
    child.on('close', (status) => {
      clearTimeout(timer)
      void chain.then(() => { if (status === 0) resolve(got); else reject(new Error(`webkit helper exited with ${String(status)}: ${errors}`)) })
    })
  })
}

await withOwnServer(info, 'webkit-resume', {}, async (server) => {
  const api = (path: string, init?: RequestInit) => fetch(`${server.url}/api${path}`, init)
  const post = (path: string, body: unknown) => api(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const idle = async (id: string) => {
    await sleep(300)
    for (let attempt = 0; attempt < 100; attempt++) {
      const sessions = (await (await api('/sessions')).json()) as { sessions: { id: string; status: string }[] }
      if (sessions.sessions.find((s) => s.id === id)?.status === 'idle') return
      await sleep(200)
    }
    throw new Error('the session never went idle')
  }
  const created = (await (await post('/sessions', { agent: 'fake', cwd: info.workspace })).json()) as { id: string }
  for (const text of ['hello resume', 'termout', ...Array.from({ length: FILL_ROUNDS }, (_, i) => `${FILLER}${String(i)}`)]) {
    await post(`/sessions/${created.id}/prompt`, { text })
    await idle(created.id)
  }

  const url = `${server.url}/?theme=light#/sessions/${created.id}`
  const prompt = `fetch('/api/sessions/${created.id}/prompt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'while hidden' }) })`
  const marks = [
    `eval:open=(document.querySelector('${CLOSED_TERMINAL}').click(), true)`,
    'wait:600',
    `eval:mark=(window.__row = document.querySelector('[data-testid="user-bubble"]'), window.__terminal = document.querySelector('[data-testid="tool-terminal"]'), true)`,
    `eval:scrolled=(() => { const e = document.querySelector('${TRANSCRIPT}'); e.scrollTop = e.scrollHeight / 2; return e.scrollTop })()`,
    'wait:600',
    `eval:before=${SNAPSHOT}`,
  ]

  for (const theme of ['light']) {
    const shot = (name: string) => `shot:${join(dir, `${name}-${theme}.png`)}`
    const kept = await drive(
      url,
      [...marks, shot('before-hide'), `eval:hide=${visibility('hidden')}`, `wait:${String(GRACE_WAIT_MS)}`, `eval:post=(${prompt}, true)`, `wait:${String(ARRIVED_WAIT_MS)}`, `eval:hidden=${SNAPSHOT}`, `eval:show=${visibility('visible')}`, `wait:${String(ARRIVAL_WAIT_MS)}`, `eval:after=${SNAPSHOT}`, shot('after-return')],
      () => Promise.resolve(),
    )
    const before = kept.get('before') as Counts
    const hidden = kept.get('hidden') as Counts
    const after = kept.get('after') as Counts
    check(`${theme}: the transcript was scrolled away from the end, with a tool terminal in it`, before.top > 0 && before.tools > 0, before)
    check(`${theme}: while hidden past the grace period nothing reaches the page`, hidden.users === before.users, hidden)
    check(`${theme}: back on the tab, the first row and the tool terminal are the same DOM nodes`, after.rowKept && after.terminalKept, after)
    check(`${theme}: the event that arrived meanwhile shows once, nothing doubled`, after.users === before.users + 1 && after.assistants === before.assistants + 1 && after.tools === before.tools && after.echoes === 1, { before, after })
    check(`${theme}: the scroll position held`, Math.abs(after.top - before.top) <= SCROLL_TOLERANCE_PX, { before: before.top, after: after.top })

    let restarted = false
    const replaced = await drive(
      url,
      [...marks, `eval:hide=${visibility('hidden')}`, `wait:${String(GRACE_WAIT_MS)}`, 'eval:released=true', `wait:${String(RESTART_WINDOW_MS)}`, `eval:show=${visibility('visible')}`, `wait:${String(ARRIVAL_WAIT_MS)}`, `eval:after=${SNAPSHOT}`, shot('after-restart')],
      async (label) => {
        if (label !== 'released' || restarted) return
        restarted = true
        await server.stop()
        await server.start()
      },
    )
    const was = replaced.get('before') as Counts
    const now = replaced.get('after') as Counts
    check(`${theme}: after a server restart while hidden the state is replaced, not duplicated`, now.users === was.users && now.assistants === was.assistants && now.tools === was.tools, { was, now })
    check(`${theme}: the reset threw the old rows away`, !now.rowKept, now)
  }
})

writeFileSync(join(dir, 'result.json'), JSON.stringify(results, null, 2))
process.exit(results.every((r) => r.ok) ? 0 : 1)
