import { fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installTitlebar } from '../src/lib/titlebar.ts'

interface WebkitHost {
  webkit?: { messageHandlers: { external: { postMessage: (message: string) => void } } }
}

const host = window as Window & WebkitHost

const MAC_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)'
const LINUX_AGENT = 'Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'

function region(style: string): HTMLElement {
  const element = document.createElement('div')
  element.setAttribute('style', style)
  document.body.append(element)
  return element
}

describe('installTitlebar', () => {
  const post = vi.fn<(message: string) => void>()
  let dispose: () => void = () => undefined

  beforeEach(() => {
    post.mockClear()
  })
  afterEach(() => {
    dispose()
    vi.restoreAllMocks()
    delete host.webkit
    document.body.replaceChildren()
  })

  function enterShell(agent = MAC_AGENT) {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(agent)
    host.webkit = { messageHandlers: { external: { postMessage: post } } }
    dispose = installTitlebar(window)
  }

  it('does nothing in a plain browser', () => {
    dispose = installTitlebar(window)
    const bar = region('--wails-draggable: drag')
    fireEvent.mouseDown(bar, { button: 0, detail: 1 })
    fireEvent.mouseMove(bar, { buttons: 1 })
    fireEvent.dblClick(bar)
    expect(document.documentElement.dataset['shell']).toBeUndefined()
    expect(post).not.toHaveBeenCalled()
  })

  it('on Linux marks the page as a Linux shell and wires no drag, no double click and no full-screen padding, and still tells the shell it can take scripts', () => {
    enterShell(LINUX_AGENT)
    const bar = region('--wails-draggable: drag')
    fireEvent.mouseDown(bar, { button: 0, detail: 1, buttons: 1 })
    fireEvent.mouseMove(bar, { buttons: 1 })
    fireEvent.dblClick(bar)
    window.dispatchEvent(new CustomEvent('mishu:window', { detail: { fullscreen: true } }))

    expect(document.documentElement.dataset['shell']).toBe('linux')
    expect(document.documentElement.dataset['fullscreen']).toBeUndefined()
    expect(post.mock.calls).toEqual([['wails:runtime:ready']])
    dispose()
    expect(document.documentElement.dataset['shell']).toBeUndefined()
  })

  it('tells the shell the page can take scripts, once its listeners exist', () => {
    enterShell()
    expect(post.mock.calls).toEqual([['wails:runtime:ready']])
  })

  it('drops the shell flag for full screen and restores it on exit', () => {
    enterShell()
    const tell = (fullscreen: boolean) => window.dispatchEvent(new CustomEvent('mishu:window', { detail: { fullscreen } }))
    expect(document.documentElement.dataset['fullscreen']).toBeUndefined()
    tell(true)
    expect(document.documentElement.dataset['fullscreen']).toBe('')
    expect(document.documentElement.dataset['shell']).toBe('macos')
    tell(false)
    expect(document.documentElement.dataset['fullscreen']).toBeUndefined()
  })

  it('marks the page as running in the shell', () => {
    enterShell()
    expect(document.documentElement.dataset['shell']).toBe('macos')
    dispose()
    expect(document.documentElement.dataset['shell']).toBeUndefined()
  })

  it('starts a native window drag when the pointer moves with the button held on a drag region', () => {
    enterShell()
    const bar = region('--wails-draggable: drag')
    fireEvent.mouseDown(bar, { button: 0, detail: 1, buttons: 1 })
    fireEvent.mouseMove(bar, { buttons: 1 })
    fireEvent.mouseMove(bar, { buttons: 1 })
    expect(post.mock.calls).toEqual([['wails:runtime:ready'], ['wails:drag']])
  })

  it('does not drag from a no-drag control, from a plain click, or after the button is released', () => {
    enterShell()
    const button = region('--wails-draggable: no-drag')
    fireEvent.mouseDown(button, { button: 0, detail: 1, buttons: 1 })
    fireEvent.mouseMove(button, { buttons: 1 })

    const bar = region('--wails-draggable: drag')
    fireEvent.mouseDown(bar, { button: 0, detail: 1, buttons: 1 })
    fireEvent.mouseUp(bar, { button: 0 })
    fireEvent.mouseMove(bar, { buttons: 0 })
    fireEvent.mouseMove(bar, { buttons: 1 })

    fireEvent.mouseDown(bar, { button: 0, detail: 2, buttons: 1 })
    fireEvent.mouseMove(bar, { buttons: 1 })
    expect(post.mock.calls).toEqual([['wails:runtime:ready']])
  })

  it('asks the shell to zoom the window on a double click in a drag region only', () => {
    enterShell()
    const bar = region('--wails-draggable: drag')
    const button = region('--wails-draggable: no-drag')
    expect(fireEvent.dblClick(button)).toBe(true)
    expect(post.mock.calls).toEqual([['wails:runtime:ready']])
    expect(fireEvent.dblClick(bar)).toBe(false)
    expect(post.mock.calls).toEqual([['wails:runtime:ready'], ['mishu:titlebar:doubleclick']])
  })
})
