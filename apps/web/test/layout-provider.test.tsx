import { act, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { LayoutId, LayoutResponse, LayoutSizes } from '@mishu/protocol'
import type { LayoutApi } from '../src/api/layout.ts'
import { LayoutProvider, useLayout } from '../src/state/layout.tsx'

interface Write {
  readonly id: LayoutId
  readonly size: number | null
}

function fakeApi(options: { sizes?: LayoutSizes; getFails?: boolean; setFails?: boolean; holdSets?: boolean } = {}) {
  const started: Write[] = []
  const finished: Write[] = []
  const releases: (() => void)[] = []
  let gets = 0
  const layout: LayoutApi = {
    get: () => {
      gets += 1
      return options.getFails === true ? Promise.reject(new Error('down')) : Promise.resolve({ sizes: options.sizes ?? {}, shown: {} })
    },
    setShown: () => Promise.resolve(),
    set: (id, size) => {
      started.push({ id, size })
      const settle = () => {
        if (options.setFails === true) return Promise.reject(new Error('write failed'))
        finished.push({ id, size })
        return Promise.resolve()
      }
      if (options.holdSets !== true) return settle()
      return new Promise<void>((resolve, reject) => {
        releases.push(() => { settle().then(resolve, reject) })
      })
    },
  }
  return { api: { layout }, started, finished, releases, gets: () => gets }
}

function Probe() {
  const { sizes, ready, save } = useLayout()
  return (
    <div>
      <output data-testid="state">{JSON.stringify({ sizes, ready })}</output>
      <button onClick={() => { save('sidebar', 300) }}>a</button>
      <button onClick={() => { save('sidebar', 310) }}>b</button>
      <button onClick={() => { save('panel', 500) }}>panel</button>
      <button onClick={() => { save('sidebar', null) }}>reset</button>
    </div>
  )
}

function state(): { sizes: LayoutSizes; ready: boolean } {
  return JSON.parse(screen.getByTestId('state').textContent) as { sizes: LayoutSizes; ready: boolean }
}

describe('LayoutProvider', () => {
  it('is not ready until the saved sizes arrive, then exposes them', async () => {
    const fake = fakeApi({ sizes: { sidebar: 320, active: 150 } })
    render(<LayoutProvider api={fake.api}><Probe /></LayoutProvider>)
    expect(state().ready).toBe(false)
    await waitFor(() => { expect(state().ready).toBe(true) })
    expect(state().sizes).toEqual({ sidebar: 320, active: 150 })
    expect(fake.gets()).toBe(1)
  })

  it('ignores a load that finishes after the layout api was replaced', async () => {
    let finishOld: (sizes: LayoutSizes) => void = () => undefined
    const old: LayoutApi = { get: () => new Promise<LayoutResponse>((resolve) => { finishOld = (sizes) => { resolve({ sizes, shown: {} }) } }), set: () => Promise.resolve(), setShown: () => Promise.resolve() }
    const current = fakeApi({ sizes: { panel: 400 } })
    const view = render(<LayoutProvider api={{ layout: old }}><Probe /></LayoutProvider>)
    view.rerender(<LayoutProvider api={current.api}><Probe /></LayoutProvider>)
    await waitFor(() => { expect(state().sizes).toEqual({ panel: 400 }) })
    await act(async () => {
      finishOld({ sidebar: 250 })
      await Promise.resolve()
    })
    expect(state().sizes).toEqual({ panel: 400 })
  })

  it('falls back to defaults when the sizes cannot be loaded', async () => {
    const fake = fakeApi({ getFails: true })
    render(<LayoutProvider api={fake.api}><Probe /></LayoutProvider>)
    await waitFor(() => { expect(state().ready).toBe(true) })
    expect(state().sizes).toEqual({})
  })

  it('updates the sizes at once and sends the write to the server', async () => {
    const fake = fakeApi()
    render(<LayoutProvider api={fake.api}><Probe /></LayoutProvider>)
    await waitFor(() => { expect(state().ready).toBe(true) })
    act(() => { screen.getByText('panel').click() })
    expect(state().sizes).toEqual({ panel: 500 })
    await waitFor(() => { expect(fake.finished).toEqual([{ id: 'panel', size: 500 }]) })
  })

  it('sends writes for one id in order, each after the previous finished', async () => {
    const fake = fakeApi({ holdSets: true })
    render(<LayoutProvider api={fake.api}><Probe /></LayoutProvider>)
    await waitFor(() => { expect(state().ready).toBe(true) })
    act(() => {
      screen.getByText('a').click()
      screen.getByText('b').click()
      screen.getByText('reset').click()
    })
    await waitFor(() => { expect(fake.started).toEqual([{ id: 'sidebar', size: 300 }]) })
    act(() => { fake.releases[0]?.() })
    await waitFor(() => { expect(fake.started).toHaveLength(2) })
    act(() => { fake.releases[1]?.() })
    await waitFor(() => { expect(fake.started).toHaveLength(3) })
    act(() => { fake.releases[2]?.() })
    await waitFor(() => { expect(fake.finished).toEqual([{ id: 'sidebar', size: 300 }, { id: 'sidebar', size: 310 }, { id: 'sidebar', size: null }]) })
  })

  it('does not make one id wait for another', async () => {
    const fake = fakeApi({ holdSets: true })
    render(<LayoutProvider api={fake.api}><Probe /></LayoutProvider>)
    await waitFor(() => { expect(state().ready).toBe(true) })
    act(() => {
      screen.getByText('a').click()
      screen.getByText('panel').click()
    })
    await waitFor(() => { expect(fake.started).toEqual([{ id: 'sidebar', size: 300 }, { id: 'panel', size: 500 }]) })
  })

  it('keeps the local size when a write fails and does not retry it', async () => {
    const fake = fakeApi({ setFails: true })
    render(<LayoutProvider api={fake.api}><Probe /></LayoutProvider>)
    await waitFor(() => { expect(state().ready).toBe(true) })
    act(() => { screen.getByText('a').click() })
    await waitFor(() => { expect(fake.started).toHaveLength(1) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)) })
    expect(state().sizes).toEqual({ sidebar: 300 })
    expect(fake.started).toHaveLength(1)
    act(() => { screen.getByText('b').click() })
    await waitFor(() => { expect(fake.started).toHaveLength(2) })
    expect(state().sizes).toEqual({ sidebar: 310 })
  })

  it('drops a pane from the sizes when it is reset', async () => {
    const fake = fakeApi({ sizes: { sidebar: 320, panel: 400 } })
    render(<LayoutProvider api={fake.api}><Probe /></LayoutProvider>)
    await waitFor(() => { expect(state().ready).toBe(true) })
    act(() => { screen.getByText('reset').click() })
    expect(state().sizes).toEqual({ panel: 400 })
  })
})

describe('useLayout without a provider', () => {
  it('is ready with no saved sizes and a save that does nothing', () => {
    render(<Probe />)
    expect(state()).toEqual({ sizes: {}, ready: true })
    act(() => { screen.getByText('a').click() })
    expect(state()).toEqual({ sizes: {}, ready: true })
  })
})
