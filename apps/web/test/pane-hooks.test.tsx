import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LayoutProvider } from '../src/state/layout.tsx'
import { useElementSize } from '../src/state/useElementSize.ts'
import { useHeightPane, usePane } from '../src/state/usePane.ts'
import { fakeBoxes, recordingLayout } from './layout-fakes.ts'
import type { Write } from './layout-fakes.ts'
import type { ReactNode } from 'react'

function withLayout(fake: ReturnType<typeof recordingLayout>) {
  return ({ children }: { children: ReactNode }) => <LayoutProvider api={fake.api}>{children}</LayoutProvider>
}

describe('usePane', () => {
  it('starts at the default and at a saved size once the layout loads', async () => {
    const fake = recordingLayout({ sidebar: 333 })
    const { result } = renderHook(() => ({ sidebar: usePane('sidebar'), active: usePane('active') }), { wrapper: withLayout(fake) })
    expect(result.current.sidebar.size).toBe(280)
    await waitFor(() => { expect(result.current.sidebar.size).toBe(333) })
    expect(result.current.active.size).toBe('auto')
  })

  it('shows a live size without saving it, and saves it on commit', async () => {
    const fake = recordingLayout()
    const { result } = renderHook(() => usePane('panel'), { wrapper: withLayout(fake) })
    act(() => { result.current.resize(500) })
    expect(result.current.size).toBe(500)
    expect(result.current.live).toBe(true)
    expect(fake.writes).toEqual([])
    act(() => { result.current.commit(510) })
    expect(result.current.live).toBe(false)
    expect(result.current.size).toBe(510)
    await waitFor(() => { expect(fake.writes).toEqual<Write[]>([{ id: 'panel', size: 510 }]) })
  })

  it('goes back to the default on reset and saves null', async () => {
    const fake = recordingLayout({ panel: 600 })
    const { result } = renderHook(() => usePane('panel'), { wrapper: withLayout(fake) })
    await waitFor(() => { expect(result.current.size).toBe(600) })
    act(() => { result.current.resize(700) })
    act(() => { result.current.reset() })
    expect(result.current.size).toBe(380)
    await waitFor(() => { expect(fake.writes).toEqual<Write[]>([{ id: 'panel', size: null }]) })
  })

  it('drops a live size on cancel and keeps what was saved', async () => {
    const fake = recordingLayout({ sidebar: 300 })
    const { result } = renderHook(() => usePane('sidebar'), { wrapper: withLayout(fake) })
    await waitFor(() => { expect(result.current.size).toBe(300) })
    act(() => { result.current.resize(210) })
    act(() => { result.current.cancel() })
    expect(result.current.size).toBe(300)
    expect(fake.writes).toEqual([])
  })

  it('shows defaults and drops saves when there is no provider', () => {
    const { result } = renderHook(() => usePane('terminal'))
    expect(result.current.size).toBe(300)
    act(() => { result.current.commit(400) })
    expect(result.current.size).toBe(300)
  })
})

describe('useElementSize', () => {
  let boxes: ReturnType<typeof fakeBoxes>
  beforeEach(() => { boxes = fakeBoxes() })
  afterEach(() => { boxes.restore() })

  function Probe() {
    const ref = useRef<HTMLDivElement>(null)
    const { width, height } = useElementSize(() => ref.current)
    return <div ref={ref} data-testid="probe">{`${String(width)}x${String(height)}`}</div>
  }

  it('reads the size after the first render and follows resizes', () => {
    render(<Probe />)
    const probe = screen.getByTestId('probe')
    expect(probe.textContent).toBe('0x0')
    act(() => { boxes.set(probe, { width: 300, height: 200 }) })
    expect(probe.textContent).toBe('300x200')
    act(() => { boxes.set(probe, { width: 410, height: 90 }) })
    expect(probe.textContent).toBe('410x90')
  })

  it('reads an element that already has a size without waiting for an observer callback', () => {
    const element = document.createElement('div')
    boxes.set(element, { width: 120, height: 45 })
    const { result } = renderHook(() => useElementSize(() => element))
    expect(result.current).toEqual({ width: 120, height: 45 })
  })

  it('stops observing when it unmounts', () => {
    const disconnect = vi.fn()
    vi.stubGlobal('ResizeObserver', class {
      observe() { return undefined }
      disconnect = disconnect
    })
    const view = render(<Probe />)
    expect(disconnect).not.toHaveBeenCalled()
    view.unmount()
    expect(disconnect).toHaveBeenCalledTimes(1)
  })

  it('stays at zero where there is no ResizeObserver', () => {
    vi.stubGlobal('ResizeObserver', undefined)
    render(<Probe />)
    expect(screen.getByTestId('probe').textContent).toBe('0x0')
  })
})

describe('useHeightPane', () => {
  let boxes: ReturnType<typeof fakeBoxes>
  beforeEach(() => { boxes = fakeBoxes() })
  afterEach(() => { boxes.restore() })

  function Probe({ fake }: { fake: ReturnType<typeof recordingLayout> }) {
    return (
      <LayoutProvider api={fake.api}>
        <section data-testid="container">
          <Inner />
        </section>
      </LayoutProvider>
    )
  }

  function Inner() {
    const ref = useRef<HTMLDivElement>(null)
    const pane = useHeightPane('active', ref)
    return (
      <div ref={ref} data-testid="box" data-height={String(pane.height)} data-max={pane.handle.max} data-value={pane.handle.value} data-min={pane.handle.min} data-axis={pane.handle.axis} data-sign={pane.handle.sign} data-measured={pane.handle.measure?.()}>
        <button onClick={() => { pane.handle.onResize(150) }}>resize</button>
        <button onClick={() => { pane.handle.onCommit(160) }}>commit</button>
        <button onClick={() => { pane.handle.onReset() }}>reset</button>
        <button onClick={() => { pane.cancel() }}>cancel</button>
      </div>
    )
  }

  it('is auto until dragged and reports the measured height as the handle value', () => {
    render(<Probe fake={recordingLayout()} />)
    const box = screen.getByTestId('box')
    act(() => {
      boxes.set(screen.getByTestId('container'), { width: 280, height: 700 })
      boxes.set(box, { width: 280, height: 140 })
    })
    expect(box.dataset['height']).toBe('auto')
    expect(box.dataset['value']).toBe('140')
    expect(box.dataset['max']).toBe('520')
  })

  it('describes a horizontal handle on the pane top edge that starts a drag from the box height', () => {
    render(<Probe fake={recordingLayout()} />)
    const box = screen.getByTestId('box')
    act(() => { boxes.set(box, { width: 280, height: 140 }) })
    expect(box.dataset['axis']).toBe('height')
    expect(box.dataset['sign']).toBe('-1')
    expect(box.dataset['min']).toBe('72')
    expect(box.dataset['measured']).toBe('140')
  })

  it('takes the dragged size and holds a saved size inside a shorter container', async () => {
    const fake = recordingLayout({ active: 400 })
    render(<Probe fake={fake} />)
    const box = screen.getByTestId('box')
    await waitFor(() => { expect(box.dataset['height']).toBe('400') })
    act(() => { boxes.set(screen.getByTestId('container'), { width: 280, height: 500 }) })
    expect(box.dataset['height']).toBe('320')
    expect(box.dataset['value']).toBe('320')
    fireEvent.click(screen.getByText('resize'))
    expect(box.dataset['height']).toBe('150')
    fireEvent.click(screen.getByText('commit'))
    await waitFor(() => { expect(fake.writes).toEqual<Write[]>([{ id: 'active', size: 160 }]) })
  })

  it('goes back to auto on reset and saves null, and drops a dragged height on cancel', async () => {
    const fake = recordingLayout({ active: 400 })
    render(<Probe fake={fake} />)
    const box = screen.getByTestId('box')
    await waitFor(() => { expect(box.dataset['height']).toBe('400') })
    fireEvent.click(screen.getByText('resize'))
    expect(box.dataset['height']).toBe('150')
    fireEvent.click(screen.getByText('cancel'))
    expect(box.dataset['height']).toBe('400')
    fireEvent.click(screen.getByText('reset'))
    expect(box.dataset['height']).toBe('auto')
    await waitFor(() => { expect(fake.writes).toEqual<Write[]>([{ id: 'active', size: null }]) })
  })
})
