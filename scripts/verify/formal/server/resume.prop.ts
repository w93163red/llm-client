import fc from 'fast-check'
import { expect, it } from 'vitest'
import { parseCursor, TranscriptEvent } from '@mishu/protocol'
import {
  clientCommands,
  commandSequence,
  cutQueuedBytes,
  eventsFile,
  fileSize,
  freshDir,
  numRuns,
  RecordIds,
  removeDir,
  seed,
  SESSION_ID,
  session,
  startLifetime,
  storeCommands,
} from './harness.ts'
import type { Command, Lifetime } from './harness.ts'

type Frame = { readonly kind: 'event'; readonly epoch: string; readonly seq: number; readonly text: string } | { readonly kind: 'reset' } | { readonly kind: 'synced' }

interface Held {
  readonly epoch: string
  readonly seq: number
  readonly text: string
}

const FRAME_WAIT_MS = 2000

function parseFrame(block: string): Frame | null {
  const fields = new Map<string, string>()
  for (const line of block.split('\n')) {
    const colon = line.indexOf(': ')
    if (colon > 0) fields.set(line.slice(0, colon), line.slice(colon + 2))
  }
  const name = fields.get('event')
  if (name === 'reset' || name === 'synced') return { kind: name }
  const id = fields.get('id')
  const data = fields.get('data')
  if (id === undefined || data === undefined) return null
  const cursor = parseCursor(id)
  const event = TranscriptEvent.parse(JSON.parse(data))
  if (cursor === null || event.kind !== 'title') throw new Error(`unexpected frame ${block}`)
  return { kind: 'event', epoch: cursor.epoch, seq: cursor.seq, text: event.text }
}

class Browser {
  held: Held[] = []
  lastEventId: string | undefined
  inbox: Frame[] = []
  #stream: AbortController | null = null

  get open(): boolean {
    return this.#stream !== null
  }

  async connect(url: string): Promise<'served' | 'gone'> {
    const controller = new AbortController()
    const response = await fetch(`${url}/api/sessions/${SESSION_ID}/events`, {
      headers: this.lastEventId === undefined ? {} : { 'last-event-id': this.lastEventId },
      signal: controller.signal,
    })
    if (response.status === 404) return 'gone'
    if (response.status !== 200 || response.body === null) throw new Error(`events answered ${String(response.status)}`)
    this.#stream = controller
    void this.#read(response.body, controller.signal)
    await this.waitFor((frames) => frames.some((frame) => frame.kind === 'synced'))
    return 'served'
  }

  async #read(body: ReadableStream<Uint8Array>, signal: AbortSignal): Promise<void> {
    const decoder = new TextDecoder()
    let buffer = ''
    try {
      for await (const chunk of body) {
        if (signal.aborted) return
        buffer += decoder.decode(chunk, { stream: true })
        let end = buffer.indexOf('\n\n')
        while (end !== -1) {
          const frame = parseFrame(buffer.slice(0, end))
          if (frame) this.inbox.push(frame)
          buffer = buffer.slice(end + 2)
          end = buffer.indexOf('\n\n')
        }
      }
    } catch {
      return
    }
  }

  async waitFor(ready: (inbox: readonly Frame[]) => boolean): Promise<void> {
    const started = Date.now()
    while (!ready(this.inbox) && Date.now() - started < FRAME_WAIT_MS) await new Promise((resolve) => setTimeout(resolve, 2))
  }

  receive(count: number): void {
    for (const frame of this.inbox.splice(0, count)) {
      if (frame.kind === 'reset') this.held = []
      if (frame.kind !== 'event') continue
      this.held.push({ epoch: frame.epoch, seq: frame.seq, text: frame.text })
      this.lastEventId = `${frame.epoch}.${String(frame.seq)}`
    }
  }

  cut(): void {
    this.#stream?.abort()
    this.#stream = null
    this.inbox = []
  }

  reload(): void {
    this.cut()
    this.held = []
    this.lastEventId = undefined
  }
}

const logOf = (life: Lifetime) => life.store.events(SESSION_ID).map((event) => (event.kind === 'title' ? event.text : event.kind))

function checkHeld(browser: Browser, life: Lifetime, history: ReadonlyMap<string, readonly string[]>): void {
  const { held } = browser
  expect(
    held.map((event) => event.seq),
    'GapFree: the page holds seq 1..n once each, in order',
  ).toEqual(held.map((_, index) => index + 1))
  expect(new Set(held.map((event) => event.epoch)).size, 'OneEpoch: the page never mixes two server lifetimes').toBeLessThanOrEqual(1)
  const epoch = held[0]?.epoch
  if (epoch === undefined) return
  const log = epoch === life.server.epoch ? logOf(life) : history.get(epoch)
  expect(
    held.map((event) => event.text),
    'Agrees: every held event is the record the server had at that seq in that lifetime',
  ).toEqual(log?.slice(0, held.length))
  if (browser.open && browser.inbox.length === 0) {
    expect(
      held.map((event) => `${event.epoch}.${event.text}`),
      'CaughtUp: an open stream with nothing in flight has delivered the whole log',
    ).toEqual(logOf(life).map((text) => `${life.server.epoch}.${text}`))
  }
}

it('GapFree, OneEpoch, Agrees and CaughtUp over cuts, reloads, restarts and crashes, through the real HTTP server', async () => {
  await fc.assert(
    fc.asyncProperty(commandSequence([...storeCommands, ...clientCommands]), async (commands: Command[]) => {
      const dir = await freshDir()
      const browser = new Browser()
      let life = await startLifetime(dir)
      try {
        const ids = new RecordIds()
        const history = new Map<string, readonly string[]>()
        life.store.save(session())
        await life.store.flush()
        let durable = 0
        let crashed = false
        for (const command of commands) {
          switch (command.op) {
            case 'append': {
              const inFlight = browser.inbox.length
              life.store.append(SESSION_ID, ids.drafts(command.count), '2026-11-11T00:00:00.000Z')
              if (browser.open) await browser.waitFor((inbox) => inbox.length >= inFlight + command.count)
              break
            }
            case 'flush':
              await life.store.flush()
              durable = await fileSize(eventsFile(dir))
              break
            case 'open':
              if (!browser.open) expect(await browser.connect(life.server.url), 'the events route serves a listed session').toBe('served')
              break
            case 'receive':
              browser.receive(command.frames)
              break
            case 'cut':
              browser.cut()
              break
            case 'reload':
              browser.reload()
              break
            case 'restart':
            case 'crash': {
              browser.cut()
              history.set(life.server.epoch, logOf(life))
              await life.server.close()
              durable = command.op === 'crash' ? await cutQueuedBytes(eventsFile(dir), durable, command.keepPermille) : await fileSize(eventsFile(dir))
              if (command.op === 'crash') crashed = true
              life = await startLifetime(dir)
              if (life.store.get(SESSION_ID) === undefined) {
                expect(crashed, 'a session is lost only after a crash tore its event file (F1, checked by survives.prop.ts)').toBe(true)
                return
              }
              break
            }
          }
          checkHeld(browser, life, history)
        }
      } finally {
        browser.cut()
        await life.server.close()
        await removeDir(dir)
      }
    }),
    { numRuns, ...(seed === undefined ? {} : { seed }) },
  )
}, 300_000)
