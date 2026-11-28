import type { ChildProcess } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'vitest'
import { createMishuServer } from '../src/index.ts'
import type { MishuServer, MishuServerOptions } from '../src/index.ts'

export async function tempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'mishu-server-'))
}

export async function removeDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true })
}

export function ownedByTest<T extends ChildProcess>(context: TestContext, child: T): T {
  const stop = (): void => {
    child.kill('SIGKILL')
  }
  if (context.signal.aborted) stop()
  else context.signal.addEventListener('abort', stop, { once: true })
  context.onTestFinished(async () => {
    if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return
    const exited = new Promise<void>((resolve) => child.once('exit', () => { resolve() }))
    stop()
    await exited
  })
  return child
}

export function startServer(dataDir: string, extra: Partial<MishuServerOptions> = {}): Promise<MishuServer> {
  return createMishuServer({
    dataDir,
    host: '127.0.0.1',
    port: 0,
    env: { ...process.env, HOME: join(dataDir, 'home'), CLAUDE_CONFIG_DIR: join(dataDir, 'home', '.claude'), PI_CODING_AGENT_DIR: join(dataDir, 'home', '.pi', 'agent'), MISHU_DEV_FAKE_AGENT: '1' },
    ...extra,
  })
}

export async function api(server: MishuServer, method: string, path: string, body?: unknown): Promise<{ status: number; json: unknown }> {
  const response = await fetch(`${server.url}${path}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  })
  return { status: response.status, json: await response.json() }
}

export interface Frame {
  readonly id?: string
  readonly event?: string
  readonly data?: string
  readonly comment?: string
}

function parseFrame(text: string): Frame {
  const frame: { id?: string; event?: string; data?: string; comment?: string } = {}
  for (const line of text.split('\n')) {
    if (line.startsWith(':')) frame.comment = line.slice(1).trim()
    else if (line.startsWith('id: ')) frame.id = line.slice(4)
    else if (line.startsWith('event: ')) frame.event = line.slice(7)
    else if (line.startsWith('data: ')) frame.data = line.slice(6)
  }
  return frame
}

export async function readFrames(
  server: MishuServer,
  path: string,
  until: (frames: readonly Frame[]) => boolean,
  headers: Record<string, string> = {},
): Promise<Frame[]> {
  const controller = new AbortController()
  const response = await fetch(`${server.url}${path}`, { headers, signal: controller.signal })
  if (response.body === null) throw new Error('no body')
  const reader: ReadableStreamDefaultReader<Uint8Array> = response.body.getReader()
  const decoder = new TextDecoder()
  const frames: Frame[] = []
  let buffer = ''
  const timer = setTimeout(() => {
    controller.abort()
  }, 8000)
  try {
    while (!until(frames)) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let cut = buffer.indexOf('\n\n')
      while (cut !== -1) {
        frames.push(parseFrame(buffer.slice(0, cut)))
        buffer = buffer.slice(cut + 2)
        cut = buffer.indexOf('\n\n')
      }
    }
  } finally {
    clearTimeout(timer)
    controller.abort()
  }
  return frames
}

export async function waitFor(check: () => Promise<boolean>, what: string, timeoutMs = 5000): Promise<void> {
  const started = Date.now()
  while (!(await check())) {
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 15))
  }
}
