import { spawnSync } from 'node:child_process'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MAX_TERMINALS_PER_SESSION, TerminalError, TerminalService } from '../src/terminals.ts'

let cwd = ''
let service: TerminalService
let clock = 1_000_000

beforeEach(async () => {
  cwd = await realpath(await mkdtemp(join(tmpdir(), 'mishu-terminal-')))
  clock = 1_000_000
  service = new TerminalService({
    sessions: { get: (id) => (id === 's1' ? { cwd } : undefined) },
    shell: '/bin/sh',
    shellArgs: [],
    env: { PATH: process.env['PATH'], MISHU_SECRET: 'x' },
    now: () => clock,
  })
})
afterEach(async () => {
  await service.dispose()
  await rm(cwd, { recursive: true, force: true })
})

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function until(check: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 5000
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

function collect(id: string, cursor?: number) {
  let text = ''
  const exits: unknown[] = []
  const closed: boolean[] = []
  const attached = service.attach(id, cursor, {
    onOutput(chunk) {
      text += chunk.toString('utf8')
    },
    onExit(exit) {
      exits.push(exit)
    },
    onClosed() {
      closed.push(true)
    },
  })
  text += Buffer.concat(attached.replay.chunks).toString('utf8')
  return { attached, exits, closed, text: () => text }
}

const type = (id: string, line: string) => { service.write(id, Buffer.from(`${line}\r`)) }

describe('TerminalService', () => {
  it('starts the shell in the session folder, without Mishu internals in its environment', async () => {
    const info = service.create('s1', { cols: 100, rows: 30 })
    const seen = collect(info.id)
    type(info.id, 'echo "dir=$PWD secret=[$MISHU_SECRET] term=$TERM"')

    await until(() => seen.text().includes(`dir=${cwd} secret=[] term=xterm-256color`), 'the echo')
    expect(info).toMatchObject({ sessionId: 's1', cwd, shell: '/bin/sh', cols: 100, rows: 30, startedAt: '1970-01-01T00:16:40.000Z' })
    expect(alive(info.pid)).toBe(true)
  })

  it('replays what was printed before a client attached, then continues live from the cursor', async () => {
    const info = service.create('s1', { cols: 80, rows: 24 })
    type(info.id, 'echo first-$((6*7))')
    await until(() => (service.get(info.id)?.cursor ?? 0) > 30, 'the first output')

    const late = collect(info.id)
    expect(late.text()).toContain('first-42')
    expect(late.attached.cursor).toBe(service.get(info.id)?.cursor)

    type(info.id, 'echo second-$((6*8))')
    await until(() => late.text().includes('second-48'), 'live output')
    const resumed = collect(info.id, late.attached.cursor)
    expect(resumed.text()).not.toContain('first-42')
    expect(resumed.text()).toContain('second-48')
  })

  it('applies a resize to the pty', async () => {
    const info = service.create('s1', { cols: 80, rows: 24 })
    const seen = collect(info.id)
    service.resize(info.id, 132, 41)
    type(info.id, 'stty size')

    await until(() => seen.text().includes('41 132'), 'stty output')
    expect(service.get(info.id)).toMatchObject({ cols: 132, rows: 41 })
  })

  it('accepts a ticket once, for its own terminal, and not after it expired', () => {
    const a = service.create('s1', { cols: 80, rows: 24 })
    const b = service.create('s1', { cols: 80, rows: 24 })

    const ticket = service.issueTicket(a.id)
    expect(service.redeemTicket(ticket, b.id)).toBe(false)
    expect(service.redeemTicket(ticket, a.id)).toBe(false)

    const again = service.issueTicket(a.id)
    expect(service.redeemTicket(again, a.id)).toBe(true)
    expect(service.redeemTicket(again, a.id)).toBe(false)

    const stale = service.issueTicket(a.id)
    clock += 60_001
    expect(service.redeemTicket(stale, a.id)).toBe(false)
  })

  it('kills the shell and a command running in it when the terminal is closed', async () => {
    const info = service.create('s1', { cols: 80, rows: 24 })
    const seen = collect(info.id)
    type(info.id, 'echo child=$$; sleep 4242')
    await until(() => /child=\d+/.test(seen.text()), 'the shell pid')
    await until(() => spawnSync('pgrep', ['-f', 'sleep 4242']).status === 0, 'the sleep')

    expect(await service.kill(info.id)).toBe(true)

    expect(alive(info.pid)).toBe(false)
    expect(spawnSync('pgrep', ['-f', 'sleep 4242']).status).toBe(1)
    expect(seen.closed).toEqual([true])
    expect(service.get(info.id)).toBeUndefined()
    expect(service.list('s1')).toEqual([])
  })

  it('escalates to SIGKILL when the shell ignores SIGHUP', async () => {
    const info = service.create('s1', { cols: 80, rows: 24 })
    const seen = collect(info.id)
    type(info.id, 'trap "" HUP; echo trapped-$((1+1))')
    await until(() => seen.text().includes('trapped-2'), 'the trap')

    await service.kill(info.id)

    expect(alive(info.pid)).toBe(false)
  })

  it('kills a command that stayed in the shell group and ignores SIGHUP after the shell is gone', async () => {
    const info = service.create('s1', { cols: 80, rows: 24 })
    const seen = collect(info.id)
    type(info.id, 'set +m; (trap "" HUP; exec sleep 4949) & echo started-$((2+2))')
    await until(() => seen.text().includes('started-4'), 'the background command')
    await until(() => spawnSync('pgrep', ['-f', 'sleep 4949']).status === 0, 'the sleep')

    await service.kill(info.id)

    await until(() => spawnSync('pgrep', ['-f', 'sleep 4949']).status === 1, 'the straggler to die')
  })

  it('keeps an exited terminal listed with its exit status and replayable output', async () => {
    const info = service.create('s1', { cols: 80, rows: 24 })
    const seen = collect(info.id)
    type(info.id, 'echo bye; exit 3')

    await until(() => seen.exits.length > 0, 'the exit')
    expect(seen.exits).toEqual([{ code: 3, signal: null }])
    expect(service.get(info.id)).toMatchObject({ exit: { code: 3, signal: null } })
    expect(collect(info.id).attached.exit).toEqual({ code: 3, signal: null })
    expect(service.get(info.id)).toMatchObject({ exit: { code: 3, signal: null } })
    expect(collect(info.id).text()).toContain('bye')
  })

  it('kills every terminal of one session and leaves the others', async () => {
    const one = service.create('s1', { cols: 80, rows: 24 })
    const two = service.create('s1', { cols: 80, rows: 24 })

    await service.killSession('s1')

    expect(alive(one.pid) || alive(two.pid)).toBe(false)
    expect(service.list('s1')).toEqual([])
  })

  it('refuses an unknown session, a missing folder and more than the per-session limit', () => {
    expect(() => service.create('nope', { cols: 80, rows: 24 })).toThrow(new TerminalError('not-found', 'no session nope'))

    const gone = new TerminalService({ sessions: { get: () => ({ cwd: join(cwd, 'missing') }) }, shell: '/bin/sh', env: {} })
    expect(() => gone.create('s1', { cols: 80, rows: 24 })).toThrow(/no longer exists/)

    for (let i = 0; i < MAX_TERMINALS_PER_SESSION; i++) service.create('s1', { cols: 80, rows: 24 })
    expect(() => service.create('s1', { cols: 80, rows: 24 })).toThrow(/at most 8/)
  })

  it('kills a foreground command that ignores SIGHUP together with its shell, and reports no error', async () => {
    const info = service.create('s1', { cols: 80, rows: 24 })
    type(info.id, 'trap "" HUP; sleep 5152')
    await until(() => spawnSync('pgrep', ['-f', 'sleep 5152']).status === 0, 'the sleep')

    await expect(service.kill(info.id)).resolves.toBe(true)

    await until(() => spawnSync('pgrep', ['-f', 'sleep 5152']).status === 1, 'the sleep to die')
    expect(alive(info.pid)).toBe(false)
  })

  it('closes many terminals in a row without an error from the group signals, whether the group is already empty or not', async () => {
    const pids = Array.from({ length: 8 }, () => service.create('s1', { cols: 80, rows: 24 }).pid)
    await Promise.all(service.list('s1').map((t) => service.kill(t.id)))
    expect(pids.some(alive)).toBe(false)
    expect(service.list('s1')).toEqual([])
  })

  it('dispose leaves no shell alive', async () => {
    const pids = [service.create('s1', { cols: 80, rows: 24 }).pid, service.create('s1', { cols: 80, rows: 24 }).pid]

    await service.dispose()

    expect(pids.some(alive)).toBe(false)
  })
})
