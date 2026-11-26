import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ResizeHandle } from '../src/components/ResizeHandle.tsx'
import type { ResizeHandleProps } from '../src/components/ResizeHandle.tsx'
import { cssRule } from './layout-fakes.ts'

function setup(over: Partial<ResizeHandleProps> & { collapsible?: boolean } = {}) {
  const { collapsible = false, ...rest } = over
  const calls = { resize: vi.fn<(px: number) => void>(), commit: vi.fn<(px: number) => void>(), reset: vi.fn<() => void>(), collapse: vi.fn<() => void>() }
  const props: ResizeHandleProps = {
    id: 'sidebar',
    axis: 'width',
    label: 'Resize the sidebar',
    value: 280,
    min: 200,
    max: 480,
    sign: 1,
    onResize: calls.resize,
    onCommit: calls.commit,
    onReset: calls.reset,
    ...(collapsible ? { onCollapse: calls.collapse } : {}),
    ...rest,
  }
  const view = render(<ResizeHandle {...props} />)
  const handle = screen.getByRole('separator')
  return { ...calls, handle, view, props }
}

function drag(handle: HTMLElement, from: number, to: number, axis: 'clientX' | 'clientY' = 'clientX') {
  fireEvent.pointerDown(handle, { button: 0, pointerId: 1, [axis]: from })
  fireEvent.pointerMove(handle, { pointerId: 1, [axis]: to })
}

describe('ResizeHandle semantics', () => {
  it('is a focusable vertical separator for a width pane, with the values announced', () => {
    const { handle } = setup()
    expect(handle.getAttribute('aria-orientation')).toBe('vertical')
    expect(handle.getAttribute('aria-valuenow')).toBe('280')
    expect(handle.getAttribute('aria-valuemin')).toBe('200')
    expect(handle.getAttribute('aria-valuemax')).toBe('480')
    expect(handle.getAttribute('aria-label')).toBe('Resize the sidebar')
    expect(handle.tabIndex).toBe(0)
    expect(handle.dataset['resizeId']).toBe('sidebar')
  })

  it('is a horizontal separator for a height pane', () => {
    const { handle } = setup({ axis: 'height', id: 'terminal' })
    expect(handle.getAttribute('aria-orientation')).toBe('horizontal')
  })

  it('rounds a measured value for the announcement', () => {
    const { handle } = setup({ value: 280.6 })
    expect(handle.getAttribute('aria-valuenow')).toBe('281')
  })

  it('keeps the pointer press away from the macOS titlebar drag regions', () => {
    const base = cssRule('ResizeHandle.module.css', '.handle')
    expect(base['--wails-draggable']).toBe('no-drag')
    expect(base['touch-action']).toBe('none')
  })

  it('lies over its neighbors with a hit area wide enough to grab, and a column or row cursor for its axis', () => {
    const base = cssRule('ResizeHandle.module.css', '.handle')
    expect(base['position']).toBe('absolute')
    expect(Number(base['z-index'])).toBeGreaterThan(Number(cssRule('App.module.css', '.app[data-sidebar-overlay] > aside[aria-label="Sessions"]')['z-index']))
    expect(Number(base['z-index'])).toBeGreaterThan(Number(cssRule('App.module.css', '.app[data-panel-overlay] > [data-testid="side-panel"]')['z-index']))
    const width = cssRule('ResizeHandle.module.css', '.width')
    const height = cssRule('ResizeHandle.module.css', '.height')
    expect(width['cursor']).toBe('col-resize')
    expect(height['cursor']).toBe('row-resize')
    expect(Number.parseFloat(width['width'] ?? '0')).toBeGreaterThanOrEqual(9)
    expect(Number.parseFloat(height['height'] ?? '0')).toBeGreaterThanOrEqual(9)
  })

  it('draws its line while focused by the keyboard and while dragged', () => {
    const line = cssRule('ResizeHandle.module.css', '.handle:focus-visible::after, .handle[data-resizing]::after')
    expect(line['background']).toBeDefined()
  })

  it('takes the style of its axis and the class and style of its caller', () => {
    const { handle } = setup({ className: 'caller', style: { top: '5px' } })
    expect(handle.className).toMatch(/width/)
    expect(handle.className).not.toMatch(/height/)
    expect(handle.classList.contains('caller')).toBe(true)
    expect(handle.style.top).toBe('5px')
  })

  it('takes the style of a row for a height pane', () => {
    const { handle } = setup({ axis: 'height' })
    expect(handle.className).toMatch(/height/)
    expect(handle.className).not.toMatch(/width/)
  })
})

describe('ResizeHandle pointer', () => {
  it('reports each size during a drag and commits the last one once on release', () => {
    const { handle, resize, commit } = setup()
    drag(handle, 100, 140)
    expect(resize).toHaveBeenLastCalledWith(320)
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 170 })
    expect(resize).toHaveBeenLastCalledWith(350)
    expect(commit).not.toHaveBeenCalled()
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 170 })
    expect(commit).toHaveBeenCalledTimes(1)
    expect(commit).toHaveBeenCalledWith(350)
  })

  it('clamps to the limits while dragging', () => {
    const { handle, resize } = setup({ min: 200, max: 480 })
    drag(handle, 100, 900)
    expect(resize).toHaveBeenLastCalledWith(480)
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: -80 })
    expect(resize).toHaveBeenLastCalledWith(200)
  })

  it('follows the vertical axis for a height pane and the sign for a far-edge pane', () => {
    const { handle, resize } = setup({ axis: 'height', id: 'terminal', sign: -1, value: 300, min: 120, max: 600 })
    drag(handle, 500, 450, 'clientY')
    expect(resize).toHaveBeenLastCalledWith(350)
  })

  it('starts a drag from the measured size when the pane sizes itself', () => {
    const { handle, resize } = setup({ measure: () => 150, value: 999, min: 48, max: 400 })
    drag(handle, 100, 110)
    expect(resize).toHaveBeenLastCalledWith(160)
  })

  it('keeps its own drag when a second pointer presses it', () => {
    const { handle, resize } = setup()
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 100 })
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 140 })
    fireEvent.pointerDown(handle, { button: 0, pointerId: 2, clientX: 500 })
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 150 })
    expect(resize).toHaveBeenLastCalledWith(330)
  })

  it('takes focus when pressed', () => {
    const { handle } = setup()
    expect(document.activeElement).not.toBe(handle)
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 100 })
    expect(document.activeElement).toBe(handle)
    fireEvent.pointerUp(handle, { pointerId: 1 })
  })

  it('does not commit or resize on a plain click without movement', () => {
    const { handle, resize, commit } = setup()
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 100 })
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 100 })
    expect(resize).not.toHaveBeenCalled()
    expect(commit).not.toHaveBeenCalled()
  })

  it('ignores a press with a button other than the primary one', () => {
    const { handle, resize } = setup()
    fireEvent.pointerDown(handle, { button: 2, pointerId: 1, clientX: 100 })
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 200 })
    expect(resize).not.toHaveBeenCalled()
  })

  it('ignores moves from another pointer and moves after release', () => {
    const { handle, resize } = setup()
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 100 })
    fireEvent.pointerMove(handle, { pointerId: 2, clientX: 200 })
    expect(resize).not.toHaveBeenCalled()
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 100 })
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 200 })
    expect(resize).not.toHaveBeenCalled()
  })

  it('marks itself as resizing and locks text selection on the document only during the drag', () => {
    const { handle } = setup()
    const root = document.documentElement.style
    const set = vi.spyOn(root, 'setProperty')
    expect(handle.hasAttribute('data-resizing')).toBe(false)
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 100 })
    expect(handle.hasAttribute('data-resizing')).toBe(true)
    // jsdom reads the prefixed and the plain property as one, so a spy shows that WebKit and Firefox each get theirs.
    expect(set).toHaveBeenCalledWith('user-select', 'none')
    expect(set).toHaveBeenCalledWith('-webkit-user-select', 'none')
    expect(root.getPropertyValue('user-select')).toBe('none')
    expect(root.cursor).toBe('col-resize')
    fireEvent.pointerUp(handle, { pointerId: 1 })
    expect(handle.hasAttribute('data-resizing')).toBe(false)
    expect(root.cursor).toBe('')
    expect(root.getPropertyValue('user-select')).toBe('')
    expect(root.getPropertyValue('-webkit-user-select')).toBe('')
    set.mockRestore()
  })

  it('uses the row cursor for a height pane', () => {
    const { handle } = setup({ axis: 'height' })
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientY: 100 })
    expect(document.documentElement.style.cursor).toBe('row-resize')
    fireEvent.pointerUp(handle, { pointerId: 1 })
  })

  it('commits a cancelled drag so the saved size matches what the user saw', () => {
    const { handle, commit } = setup()
    drag(handle, 100, 130)
    fireEvent.pointerCancel(handle, { pointerId: 1 })
    expect(commit).toHaveBeenCalledWith(310)
  })

  it('releases the document lock when it unmounts mid drag', () => {
    const { handle, view } = setup()
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 100 })
    view.unmount()
    expect(document.documentElement.style.getPropertyValue('user-select')).toBe('')
    expect(document.documentElement.style.cursor).toBe('')
  })
})

describe('ResizeHandle collapse', () => {
  it('collapses once past the slack, ends the drag and reports nothing afterwards', () => {
    const { handle, resize, commit, collapse } = setup({ collapsible: true })
    drag(handle, 300, 200)
    expect(collapse).not.toHaveBeenCalled()
    expect(resize).toHaveBeenLastCalledWith(200)
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 172 })
    expect(collapse).not.toHaveBeenCalled()
    expect(resize).toHaveBeenLastCalledWith(200)
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 171 })
    expect(collapse).toHaveBeenCalledTimes(1)
    const resizes = resize.mock.calls.length
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 400 })
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 20 })
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 20 })
    expect(resize.mock.calls).toHaveLength(resizes)
    expect(collapse).toHaveBeenCalledTimes(1)
    expect(commit).not.toHaveBeenCalled()
    expect(handle.hasAttribute('data-resizing')).toBe(false)
    expect(document.documentElement.style.getPropertyValue('user-select')).toBe('')
  })

  it('only clamps at the minimum when the pane has no collapse handler', () => {
    const { handle, resize } = setup()
    drag(handle, 300, -500)
    expect(resize).toHaveBeenLastCalledWith(200)
  })
})

describe('ResizeHandle reset', () => {
  it('resets on double click and on Enter, without committing', () => {
    const { handle, reset, commit } = setup()
    fireEvent.doubleClick(handle)
    expect(reset).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(handle, { key: 'Enter' })
    expect(reset).toHaveBeenCalledTimes(2)
    expect(commit).not.toHaveBeenCalled()
  })
})

describe('ResizeHandle keyboard', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('moves 8 pixels per arrow and 32 with Shift', () => {
    const { handle, resize } = setup()
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    expect(resize).toHaveBeenLastCalledWith(288)
    fireEvent.keyDown(handle, { key: 'ArrowLeft' })
    expect(resize).toHaveBeenLastCalledWith(280)
    fireEvent.keyDown(handle, { key: 'ArrowLeft' })
    expect(resize).toHaveBeenLastCalledWith(272)
    fireEvent.keyDown(handle, { key: 'ArrowRight', shiftKey: true })
    expect(resize).toHaveBeenLastCalledWith(304)
  })

  it('goes to the limits with Home and End', () => {
    const { handle, resize } = setup()
    fireEvent.keyDown(handle, { key: 'Home' })
    expect(resize).toHaveBeenLastCalledWith(200)
    fireEvent.keyDown(handle, { key: 'End' })
    expect(resize).toHaveBeenLastCalledWith(480)
  })

  it('uses the up and down arrows for a height pane only', () => {
    const { handle, resize } = setup({ axis: 'height', id: 'active', value: 100, min: 72, max: 400 })
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    expect(resize).not.toHaveBeenCalled()
    fireEvent.keyDown(handle, { key: 'ArrowDown' })
    expect(resize).toHaveBeenLastCalledWith(108)
    fireEvent.keyDown(handle, { key: 'ArrowUp' })
    expect(resize).toHaveBeenLastCalledWith(100)
  })

  it('builds on the pending size when the parent has not re-rendered between presses', () => {
    const { handle, resize } = setup()
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    expect(resize).toHaveBeenLastCalledWith(296)
  })

  it('commits once, 250 ms after the last key', () => {
    const { handle, commit } = setup()
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    act(() => { vi.advanceTimersByTime(200) })
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    act(() => { vi.advanceTimersByTime(200) })
    expect(commit).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(60) })
    expect(commit).toHaveBeenCalledTimes(1)
    expect(commit).toHaveBeenCalledWith(296)
  })

  it('commits at once when focus leaves and when the handle unmounts', () => {
    const first = setup()
    fireEvent.keyDown(first.handle, { key: 'ArrowRight' })
    fireEvent.blur(first.handle)
    expect(first.commit).toHaveBeenCalledWith(288)
    act(() => { vi.advanceTimersByTime(500) })
    expect(first.commit).toHaveBeenCalledTimes(1)
    first.view.unmount()

    const second = setup()
    fireEvent.keyDown(second.handle, { key: 'End' })
    second.view.unmount()
    expect(second.commit).toHaveBeenCalledWith(480)
  })

  it('drops a pending commit when Enter resets', () => {
    const { handle, commit, reset } = setup()
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    fireEvent.keyDown(handle, { key: 'Enter' })
    act(() => { vi.advanceTimersByTime(500) })
    expect(reset).toHaveBeenCalledTimes(1)
    expect(commit).not.toHaveBeenCalled()
  })

  it('does not let the timer of a dropped key commit the next key early', () => {
    const { handle, commit } = setup()
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    fireEvent.keyDown(handle, { key: 'Enter' })
    act(() => { vi.advanceTimersByTime(100) })
    fireEvent.keyDown(handle, { key: 'ArrowLeft' })
    act(() => { vi.advanceTimersByTime(200) })
    expect(commit).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(60) })
    expect(commit).toHaveBeenCalledWith(272)
  })

  it('does not let the timer of a flushed key commit the next key early', () => {
    const { handle, commit } = setup()
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    fireEvent.blur(handle)
    expect(commit).toHaveBeenCalledTimes(1)
    act(() => { vi.advanceTimersByTime(100) })
    fireEvent.keyDown(handle, { key: 'ArrowLeft' })
    act(() => { vi.advanceTimersByTime(200) })
    expect(commit).toHaveBeenCalledTimes(1)
    act(() => { vi.advanceTimersByTime(60) })
    expect(commit).toHaveBeenCalledTimes(2)
  })

  it('commits a pending key before a pointer drag starts', () => {
    const { handle, commit } = setup()
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 100 })
    expect(commit).toHaveBeenCalledWith(288)
    fireEvent.pointerUp(handle, { pointerId: 1 })
  })

  it('keeps the page from scrolling on Enter and on a key that resizes, and lets every other key through', () => {
    const { handle } = setup()
    expect(fireEvent.keyDown(handle, { key: 'Enter' })).toBe(false)
    expect(fireEvent.keyDown(handle, { key: 'ArrowRight' })).toBe(false)
    expect(fireEvent.keyDown(handle, { key: 'Home' })).toBe(false)
    expect(fireEvent.keyDown(handle, { key: 'ArrowDown' })).toBe(true)
    expect(fireEvent.keyDown(handle, { key: 'a' })).toBe(true)
    expect(fireEvent.keyDown(handle, { key: 'Tab' })).toBe(true)
  })

  it('leaves browser and app shortcuts alone', () => {
    const { handle, resize } = setup()
    fireEvent.keyDown(handle, { key: 'ArrowRight', metaKey: true })
    fireEvent.keyDown(handle, { key: 'ArrowLeft', altKey: true })
    fireEvent.keyDown(handle, { key: 'ArrowLeft', ctrlKey: true })
    fireEvent.keyDown(handle, { key: 'a' })
    expect(resize).not.toHaveBeenCalled()
  })
})
