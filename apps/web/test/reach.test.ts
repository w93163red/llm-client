import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiRequestError, createHttpApi } from '../src/api/client.ts'
import { GAVE_UP_MESSAGE, RETRYING_MESSAGE, ServerUnreachableError, getConnection, resetConnection, subscribeConnection } from '../src/api/reach.ts'
import type { ReachClock } from '../src/api/reach.ts'

const WINDOW_MS = 60_000

function fakeClock(onWait?: (ms: number) => void): ReachClock & { readonly waits: number[] } {
  let now = 0
  const waits: number[] = []
  return {
    waits,
    now: () => now,
    wait: (ms, signal) => {
      waits.push(ms)
      now += ms
      onWait?.(ms)
      return signal?.aborted === true ? Promise.reject(new DOMException('Aborted', 'AbortError')) : Promise.resolve()
    },
  }
}

const down = () => Promise.reject(new TypeError('Failed to fetch'))
const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }))

function recordStates(): string[] {
  const states: string[] = []
  subscribeConnection(() => { states.push(getConnection().state) })
  return states
}

beforeEach(() => {
  resetConnection()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('a GET while the server cannot be reached', () => {
  it('retries with a doubling backoff, goes retrying then online, and returns the answer', async () => {
    const fetchStub = vi.fn<typeof fetch>()
      .mockImplementationOnce(down)
      .mockImplementationOnce(down)
      .mockImplementation(() => ok({ sessions: [] }))
    vi.stubGlobal('fetch', fetchStub)
    const clock = fakeClock()
    const states = recordStates()

    const sessions = await createHttpApi(clock).listSessions()

    expect(sessions).toEqual([])
    expect(fetchStub).toHaveBeenCalledTimes(3)
    expect(clock.waits).toEqual([250, 500])
    expect(states).toEqual(['retrying', 'online'])
    expect(getConnection()).toEqual({ state: 'online' })
  })

  it('says it is retrying while it retries', async () => {
    let seen: unknown
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockImplementationOnce(down).mockImplementation(() => ok({ sessions: [] })))
    const clock = fakeClock(() => { seen = getConnection() })
    await createHttpApi(clock).listSessions()
    expect(seen).toEqual({ state: 'retrying', message: RETRYING_MESSAGE })
    expect(RETRYING_MESSAGE).toBe('Mishu server is not reachable. Retrying...')
  })

  it('gives up after the window with the give-up message, capping the backoff near four seconds', async () => {
    const fetchStub = vi.fn<typeof fetch>(down)
    vi.stubGlobal('fetch', fetchStub)
    const clock = fakeClock()

    const failure = await createHttpApi(clock).listAgents().catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(ServerUnreachableError)
    expect(failure).toBeInstanceOf(ApiRequestError)
    expect(failure).toMatchObject({ message: GAVE_UP_MESSAGE, status: 0 })
    expect(GAVE_UP_MESSAGE).toBe('Mishu server is not reachable. Check that it is running, then try again.')
    expect(clock.waits.slice(0, 5)).toEqual([250, 500, 1000, 2000, 4000])
    expect(Math.max(...clock.waits)).toBe(4000)
    const total = clock.waits.reduce((sum, wait) => sum + wait, 0)
    expect(total).toBeLessThanOrEqual(WINDOW_MS)
    expect(total).toBeGreaterThan(WINDOW_MS - 4000)
    expect(getConnection()).toEqual({ state: 'failed', message: GAVE_UP_MESSAGE })
  })

  it('stops at once when its signal aborts, without another attempt', async () => {
    const controller = new AbortController()
    const fetchStub = vi.fn<typeof fetch>(down)
    vi.stubGlobal('fetch', fetchStub)
    const clock = fakeClock(() => { controller.abort() })

    const failure = await createHttpApi(clock).search('mishu', controller.signal).catch((error: unknown) => error)

    expect(failure).not.toBeInstanceOf(ServerUnreachableError)
    expect(controller.signal.aborted).toBe(true)
    expect(fetchStub).toHaveBeenCalledTimes(1)
    expect(clock.waits).toHaveLength(1)
  })

  it('does not treat an aborted fetch as the server being unreachable', async () => {
    const controller = new AbortController()
    controller.abort()
    const fetchStub = vi.fn<typeof fetch>((_input, init) => (init?.signal?.aborted === true ? Promise.reject(new DOMException('Aborted', 'AbortError')) : ok({})))
    vi.stubGlobal('fetch', fetchStub)
    const clock = fakeClock()

    const failure = await createHttpApi(clock).search('mishu', controller.signal).catch((error: unknown) => error)

    expect(failure).toMatchObject({ name: 'AbortError' })
    expect(fetchStub).toHaveBeenCalledTimes(1)
    expect(clock.waits).toEqual([])
    expect(getConnection()).toEqual({ state: 'online' })
  })
})

describe('a POST or DELETE while the server cannot be reached', () => {
  it('rejects at once with the give-up message and never retries a POST', async () => {
    const fetchStub = vi.fn<typeof fetch>(down)
    vi.stubGlobal('fetch', fetchStub)
    const clock = fakeClock()

    const failure = await createHttpApi(clock).prompt('s1', 'hello').catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(ServerUnreachableError)
    expect(failure).toMatchObject({ message: GAVE_UP_MESSAGE })
    expect(fetchStub).toHaveBeenCalledTimes(1)
    expect(clock.waits).toEqual([])
    expect(getConnection()).toEqual({ state: 'failed', message: GAVE_UP_MESSAGE })
  })

  it('never retries a DELETE', async () => {
    const fetchStub = vi.fn<typeof fetch>(down)
    vi.stubGlobal('fetch', fetchStub)
    const clock = fakeClock()
    await expect(createHttpApi(clock).deleteSession('s1')).rejects.toBeInstanceOf(ServerUnreachableError)
    expect(fetchStub).toHaveBeenCalledTimes(1)
    expect(clock.waits).toEqual([])
  })

  it('never retries an upload', async () => {
    const fetchStub = vi.fn<typeof fetch>(down)
    vi.stubGlobal('fetch', fetchStub)
    const clock = fakeClock()
    await expect(createHttpApi(clock).uploadImage(new Blob(['x'], { type: 'image/png' }))).rejects.toBeInstanceOf(ServerUnreachableError)
    await expect(createHttpApi(clock).upload('/api/x', new Blob(['x']))).rejects.toBeInstanceOf(ServerUnreachableError)
    expect(fetchStub).toHaveBeenCalledTimes(2)
    expect(clock.waits).toEqual([])
  })
})

describe('an HTTP answer', () => {
  it.each([403, 500])('is not the server being unreachable and is not retried (%i)', async (status) => {
    const fetchStub = vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify({ error: { code: 'forbidden', message: 'nope' } }), { status })))
    vi.stubGlobal('fetch', fetchStub)
    const clock = fakeClock()

    const failure = await createHttpApi(clock).listSessions().catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(ApiRequestError)
    expect(failure).not.toBeInstanceOf(ServerUnreachableError)
    expect(failure).toMatchObject({ status, message: 'nope' })
    expect(fetchStub).toHaveBeenCalledTimes(1)
    expect(clock.waits).toEqual([])
    expect(getConnection()).toEqual({ state: 'online' })
  })

  it('clears a failed connection', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockImplementationOnce(down).mockImplementation(() => ok({ sessions: [] })))
    const api = createHttpApi(fakeClock())
    await api.prompt('s1', 'hello').catch(() => undefined)
    expect(getConnection().state).toBe('failed')
    await api.listSessions()
    expect(getConnection()).toEqual({ state: 'online' })
  })
})

describe('the connection state', () => {
  it('stays failed while another request starts to retry, until some answer arrives', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockImplementationOnce(down).mockImplementationOnce(down).mockImplementation(() => ok({ sessions: [] })))
    const api = createHttpApi(fakeClock())
    await api.prompt('s1', 'hello').catch(() => undefined)
    expect(getConnection().state).toBe('failed')
    const states = recordStates()
    await api.listSessions()
    expect(states).toEqual(['online'])
  })
})
