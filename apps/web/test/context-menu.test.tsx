import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { item, SEPARATOR } from '../src/menu/entries.ts'
import type { MenuEntry } from '../src/menu/entries.ts'
import { MenuProvider, useMenuOpener } from '../src/menu/MenuProvider.tsx'
import { keepsNativeMenu } from '../src/menu/native.ts'

const ran: string[] = []
const note = (name: string) => () => { ran.push(name) }

function entries(): MenuEntry[] {
  return [
    item('open', 'Open', { run: note('open') }),
    item('rename', 'Rename…', { run: note('rename') }),
    item('copy', 'Copy session ID', { run: note('copy') }),
    SEPARATOR,
    item('stop', 'Stop', { disabledReason: 'Nothing is running', run: note('stop') }),
    item('kids', 'Sub-sessions', { submenu: [item('first', 'First child', { run: note('first') }), item('second', 'Second child', { run: note('second') })] }),
    item('delete', 'Delete…', { danger: true, run: note('delete') }),
  ]
}

function Surface() {
  const { open } = useMenuOpener()
  return (
    <div>
      <button type="button" data-testid="surface" onContextMenu={(event) => { open(event, 'Session', entries()) }}>row</button>
      <button type="button" data-testid="other">other</button>
      <textarea data-testid="field" defaultValue="hello" />
      <input data-testid="text-input" type="text" />
      <input data-testid="check" type="checkbox" />
      <p data-testid="blank">plain text</p>
      <div className="xterm"><span data-testid="terminal">$</span></div>
    </div>
  )
}

const setup = () => render(<MenuProvider><Surface /></MenuProvider>)
const menu = () => screen.getByRole('menu', { name: 'Session' })
const itemNamed = (name: string) => within(menu()).getByRole('menuitem', { name })
const press = (key: string, init: KeyboardEventInit = {}) => { fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init }) }
const rightClick = (element: Element, init: MouseEventInit = {}) => fireEvent.contextMenu(element, { clientX: 100, clientY: 80, ...init })

beforeEach(() => {
  ran.length = 0
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1000)
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(700)
})
afterEach(() => {
  vi.restoreAllMocks()
  window.getSelection()?.removeAllRanges()
})

describe('replacing the browser menu', () => {
  it('cancels the default menu on a surface that has its own and opens it', () => {
    setup()
    const notCancelled = rightClick(screen.getByTestId('surface'))
    expect(notCancelled).toBe(false)
    expect(within(menu()).getAllByRole('menuitem').map((entry) => entry.textContent)).toEqual(['Open', 'Rename…', 'Copy session ID', 'Stop', 'Sub-sessions', 'Delete…'])
  })

  it('cancels the default menu on blank space too and opens nothing', () => {
    setup()
    expect(rightClick(screen.getByTestId('blank'))).toBe(false)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('keeps the browser menu in a text area and a text input, and shows no menu of ours', () => {
    setup()
    expect(rightClick(screen.getByTestId('field'))).toBe(true)
    expect(rightClick(screen.getByTestId('text-input'))).toBe(true)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('cancels the default menu on a checkbox, which has no text to copy', () => {
    setup()
    expect(rightClick(screen.getByTestId('check'))).toBe(false)
  })

  it('keeps the browser menu in the terminal', () => {
    setup()
    expect(rightClick(screen.getByTestId('terminal'))).toBe(true)
  })

  it('keeps the browser menu when the press began on selected text, and takes over once the press is elsewhere or the selection is gone', () => {
    setup()
    const blank = screen.getByTestId('blank')
    const select = () => {
      const range = document.createRange()
      range.selectNodeContents(blank)
      window.getSelection()?.removeAllRanges()
      window.getSelection()?.addRange(range)
    }

    select()
    fireEvent.mouseDown(screen.getByTestId('surface'), { button: 2 })
    expect(rightClick(screen.getByTestId('surface'))).toBe(false)
    select()
    fireEvent.mouseDown(blank, { button: 2 })
    expect(rightClick(blank)).toBe(true)

    window.getSelection()?.removeAllRanges()
    fireEvent.mouseDown(blank, { button: 2 })
    expect(rightClick(blank)).toBe(false)
  })

  it('decides by element, so a text field inside another surface still keeps the browser menu', () => {
    const wrapper = document.createElement('div')
    wrapper.innerHTML = '<label><input type="search"></label><div contenteditable="true"><b>x</b></div><div contenteditable="false">y</div>'
    expect(keepsNativeMenu(wrapper.querySelector('input'), false)).toBe(true)
    expect(keepsNativeMenu(wrapper.querySelector('b'), false)).toBe(true)
    expect(keepsNativeMenu(wrapper.querySelector('[contenteditable="false"]'), false)).toBe(false)
  })
})

describe('keyboard use', () => {
  it('opens from Shift+F10 on the focused element with the first item focused, and from the menu key', () => {
    setup()
    const row = screen.getByTestId('surface')
    row.focus()
    press('F10', { shiftKey: true })
    expect(document.activeElement).toBe(itemNamed('Open'))
    press('Escape')
    expect(screen.queryByRole('menu')).toBeNull()
    press('ContextMenu')
    expect(document.activeElement).toBe(itemNamed('Open'))
  })

  it('leaves Shift+F10 alone inside a text field: no menu, and the key is not cancelled', () => {
    setup()
    const field = screen.getByTestId('field')
    field.focus()
    expect(fireEvent.keyDown(field, { key: 'F10', shiftKey: true })).toBe(true)
    expect(screen.queryByRole('menu')).toBeNull()
    screen.getByTestId('blank').setAttribute('tabindex', '0')
    screen.getByTestId('blank').focus()
    expect(fireEvent.keyDown(screen.getByTestId('blank'), { key: 'F10', shiftKey: true })).toBe(false)
  })

  it('anchors a keyboard menu at the bottom left of the focused element', () => {
    setup()
    const row = screen.getByTestId('surface')
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(40, 100, 200, 30))
    row.focus()
    press('F10', { shiftKey: true })
    expect(menu().style.left).toBe('40px')
    expect(menu().style.top).toBe('130px')
  })

  it('moves with the arrows, wrapping, Home and End, and lands on disabled items too', () => {
    setup()
    screen.getByTestId('surface').focus()
    press('ContextMenu')
    press('ArrowDown')
    expect(document.activeElement).toBe(itemNamed('Rename…'))
    press('End')
    expect(document.activeElement).toBe(itemNamed('Delete…'))
    press('ArrowDown')
    expect(document.activeElement).toBe(itemNamed('Open'))
    press('ArrowUp')
    expect(document.activeElement).toBe(itemNamed('Delete…'))
    press('Home')
    press('ArrowDown')
    press('ArrowDown')
    press('ArrowDown')
    expect(document.activeElement).toBe(itemNamed('Stop'))
    expect(itemNamed('Stop').getAttribute('aria-disabled')).toBe('true')
    expect(itemNamed('Stop').getAttribute('title')).toBe('Nothing is running')
  })

  it('runs the focused item on Enter and on Space, closes first and puts focus back on the opener', () => {
    setup()
    const row = screen.getByTestId('surface')
    row.focus()
    press('ContextMenu')
    press('ArrowDown')
    press('Enter')
    expect(ran).toEqual(['rename'])
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(row)

    press('ContextMenu')
    press(' ')
    expect(ran).toEqual(['rename', 'open'])
  })

  it('does nothing when a disabled item is activated, and keeps the menu open', () => {
    setup()
    screen.getByTestId('surface').focus()
    press('ContextMenu')
    press('End')
    press('ArrowUp')
    press('ArrowUp')
    expect(document.activeElement).toBe(itemNamed('Stop'))
    press('Enter')
    fireEvent.click(itemNamed('Stop'))
    expect(ran).toEqual([])
    expect(screen.getByRole('menu')).toBeTruthy()
  })

  it('jumps to the next item that starts with the typed letters, and starts over after a pause', () => {
    setup()
    screen.getByTestId('surface').focus()
    press('ContextMenu')
    press('d')
    expect(document.activeElement).toBe(itemNamed('Delete…'))
    press('o')
    expect(document.activeElement).toBe(itemNamed('Delete…'))
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5000)
    press('c')
    press('o')
    expect(document.activeElement).toBe(itemNamed('Copy session ID'))
  })

  it('closes on Escape and gives focus back to the element that had it', () => {
    setup()
    const other = screen.getByTestId('other')
    other.focus()
    rightClick(screen.getByTestId('surface'))
    expect(document.activeElement).toBe(menu())
    press('Escape')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(other)
  })

  it('traps Tab: it closes the menu and focus returns to the opener instead of moving behind it', () => {
    setup()
    const row = screen.getByTestId('surface')
    row.focus()
    press('ContextMenu')
    press('Tab')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(row)
    press('ContextMenu')
    press('Tab', { shiftKey: true })
    expect(document.activeElement).toBe(row)
  })

  it('opens a submenu with ArrowRight on its first item, closes it with ArrowLeft and with Escape, one level at a time', () => {
    setup()
    screen.getByTestId('surface').focus()
    press('ContextMenu')
    press('End')
    press('ArrowUp')
    expect(document.activeElement).toBe(itemNamed('Sub-sessions'))
    press('ArrowRight')
    const sub = screen.getByRole('menu', { name: 'Sub-sessions' })
    expect(document.activeElement).toBe(within(sub).getByRole('menuitem', { name: 'First child' }))
    press('ArrowLeft')
    expect(screen.queryByRole('menu', { name: 'Sub-sessions' })).toBeNull()
    expect(document.activeElement).toBe(itemNamed('Sub-sessions'))
    press('Enter')
    press('Escape')
    expect(screen.queryByRole('menu', { name: 'Sub-sessions' })).toBeNull()
    expect(screen.getByRole('menu', { name: 'Session' })).toBeTruthy()
    press('ArrowRight')
    press('ArrowDown')
    press('Enter')
    expect(ran).toEqual(['second'])
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('does not let a key the menu handles reach the rest of the page', () => {
    setup()
    const seen = vi.fn()
    document.addEventListener('keydown', seen)
    screen.getByTestId('surface').focus()
    press('ContextMenu')
    seen.mockClear()
    press('ArrowDown')
    press('Escape')
    document.removeEventListener('keydown', seen)
    expect(seen).not.toHaveBeenCalled()
  })
})

describe('pointer use', () => {
  it('runs an item on click, and closes on a press outside, on resize and on a wheel turn outside', () => {
    setup()
    rightClick(screen.getByTestId('surface'))
    fireEvent.click(itemNamed('Copy session ID'))
    expect(ran).toEqual(['copy'])
    expect(screen.queryByRole('menu')).toBeNull()

    rightClick(screen.getByTestId('surface'))
    fireEvent.pointerDown(screen.getByTestId('other'))
    expect(screen.queryByRole('menu')).toBeNull()

    rightClick(screen.getByTestId('surface'))
    act(() => { window.dispatchEvent(new Event('resize')) })
    expect(screen.queryByRole('menu')).toBeNull()

    rightClick(screen.getByTestId('surface'))
    fireEvent.wheel(screen.getByTestId('other'))
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('stays open when the page scrolls without the user, and when the wheel turns over the menu', () => {
    setup()
    rightClick(screen.getByTestId('surface'))
    fireEvent.scroll(screen.getByTestId('other'))
    fireEvent.scroll(document.body)
    expect(screen.getByRole('menu')).toBeTruthy()
    fireEvent.wheel(itemNamed('Open'))
    expect(screen.getByRole('menu')).toBeTruthy()
  })

  it('does not close on a press inside the menu, and shows no browser menu over the menu itself', () => {
    setup()
    rightClick(screen.getByTestId('surface'))
    fireEvent.pointerDown(itemNamed('Open'))
    expect(screen.getByRole('menu')).toBeTruthy()
    expect(fireEvent.contextMenu(itemNamed('Open'))).toBe(false)
    expect(screen.getByRole('menu')).toBeTruthy()
  })

  it('opens the submenu on hover and focuses the hovered item', () => {
    setup()
    rightClick(screen.getByTestId('surface'))
    fireEvent.pointerEnter(itemNamed('Sub-sessions'))
    expect(screen.getByRole('menu', { name: 'Sub-sessions' })).toBeTruthy()
    fireEvent.pointerEnter(itemNamed('Open'))
    expect(screen.queryByRole('menu', { name: 'Sub-sessions' })).toBeNull()
    expect(document.activeElement).toBe(itemNamed('Open'))
  })

  it('keeps focus on the parent item while a submenu opens on hover, so Escape closes the whole menu', () => {
    setup()
    rightClick(screen.getByTestId('surface'))
    fireEvent.pointerEnter(itemNamed('Sub-sessions'))
    expect(screen.getByRole('menu', { name: 'Sub-sessions' })).toBeTruthy()
    expect(document.activeElement).toBe(itemNamed('Sub-sessions'))
    press('Escape')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('opens a second menu at the new point when the surface is right-clicked again', () => {
    setup()
    rightClick(screen.getByTestId('surface'), { clientX: 10, clientY: 10 })
    rightClick(screen.getByTestId('surface'), { clientX: 300, clientY: 200 })
    expect(screen.getAllByRole('menu')).toHaveLength(1)
    expect(menu().style.left).toBe('300px')
  })
})

describe('keeping inside the window', () => {
  it('flips to the left and above the pointer near the right and bottom edges', () => {
    setup()
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 220, 180))
    rightClick(screen.getByTestId('surface'), { clientX: 950, clientY: 650 })
    expect(menu().style.left).toBe('730px')
    expect(menu().style.top).toBe('470px')
    expect(menu().getAttribute('data-flipped-x')).toBe('true')
    expect(menu().getAttribute('data-flipped-y')).toBe('true')
  })

  it('stays where the pointer is when there is room', () => {
    setup()
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 220, 180))
    rightClick(screen.getByTestId('surface'), { clientX: 100, clientY: 80 })
    expect(menu().style.left).toBe('100px')
    expect(menu().getAttribute('data-flipped-x')).toBeNull()
  })
})
