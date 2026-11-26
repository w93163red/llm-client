import { describe, expect, it, vi } from 'vitest'
import { createHttpLayoutApi } from '../src/api/layout.ts'
import { createMockLayout } from '../src/api/mock-layout.ts'
import { createMockApi } from '../src/api/mock.ts'

describe('createHttpLayoutApi', () => {
  it('gets the sizes from /api/layout and returns the parsed record', async () => {
    const send = vi.fn(() => Promise.resolve({ sizes: { sidebar: 300, terminal: 150 } }))
    expect(await createHttpLayoutApi(send).get()).toEqual({ sidebar: 300, terminal: 150 })
    expect(send).toHaveBeenCalledExactlyOnceWith('/api/layout', 'GET')
  })

  it('rejects a response that does not match the protocol', async () => {
    await expect(createHttpLayoutApi(() => Promise.resolve({ sizes: { sidebar: 0 } })).get()).rejects.toThrow()
    await expect(createHttpLayoutApi(() => Promise.resolve({ sizes: { nope: 10 } })).get()).rejects.toThrow()
    await expect(createHttpLayoutApi(() => Promise.resolve({})).get()).rejects.toThrow()
  })

  it('posts {id, size} to /api/layout, and null to reset', async () => {
    const send = vi.fn(() => Promise.resolve(null))
    const layout = createHttpLayoutApi(send)
    await layout.set('panel', 512)
    await layout.set('panel', null)
    expect(send.mock.calls).toEqual([
      ['/api/layout', 'POST', { id: 'panel', size: 512 }],
      ['/api/layout', 'POST', { id: 'panel', size: null }],
    ])
  })

  it('lets a failed save reach the caller', async () => {
    await expect(createHttpLayoutApi(() => Promise.reject(new Error('offline'))).set('peek', 80)).rejects.toThrow('offline')
  })
})

describe('createMockLayout', () => {
  it('starts empty or from the given sizes', async () => {
    expect(await createMockLayout().get()).toEqual({})
    expect(await createMockLayout({ sidebar: 250 }).get()).toEqual({ sidebar: 250 })
  })

  it('keeps a saved size, replaces it, and drops it on null', async () => {
    const layout = createMockLayout({ sidebar: 250 })
    await layout.set('panel', 400)
    await layout.set('sidebar', 300)
    expect(await layout.get()).toEqual({ sidebar: 300, panel: 400 })
    await layout.set('sidebar', null)
    expect(await layout.get()).toEqual({ panel: 400 })
  })

  it('hands out copies, so a caller cannot change the stored sizes', async () => {
    const initial = { sidebar: 250 }
    const layout = createMockLayout(initial)
    const first = await layout.get()
    first['sidebar'] = 999
    initial.sidebar = 111
    expect(await layout.get()).toEqual({ sidebar: 250 })
  })
})

describe('the mock api', () => {
  it('has a layout that round trips', async () => {
    const api = createMockApi()
    await api.layout.set('terminal', 200)
    expect(await api.layout.get()).toEqual({ terminal: 200 })
  })
})
