interface Bridge {
  postMessage: (message: string) => void
}

interface ShellWindow {
  webkit?: { messageHandlers?: Record<string, Partial<Bridge> | undefined> }
}

type ShellGlobal = Window & typeof globalThis

function bridgeOf(win: Window): Bridge | null {
  const external = (win as Window & ShellWindow).webkit?.messageHandlers?.['external']
  const post = external?.postMessage
  return typeof post === 'function' ? { postMessage: (message) => { post.call(external, message) } } : null
}

function isDragRegion(win: ShellGlobal, target: EventTarget | null): boolean {
  return target instanceof win.Element && win.getComputedStyle(target).getPropertyValue('--wails-draggable').trim() === 'drag'
}

const DOUBLE_CLICK_MESSAGE = 'mishu:titlebar:doubleclick'

type ShellPlatform = 'macos' | 'linux'

function platformOf(win: ShellGlobal): ShellPlatform {
  return /Macintosh|Mac OS X/.test(win.navigator.userAgent) ? 'macos' : 'linux'
}

// The shell shows this page from its own server, so Wails' injected runtime is absent and the page speaks the runtime's wails:drag message itself.
// Only the macOS window runs its content under the title bar. A Linux window keeps its native decorations, so the page has no drag regions and no traffic-light padding, but it still tells the shell it can take scripts.
export function installTitlebar(win: ShellGlobal = window): () => void {
  const bridge = bridgeOf(win)
  if (bridge === null) return () => undefined

  const root = win.document.documentElement
  const platform = platformOf(win)
  root.dataset['shell'] = platform
  if (platform === 'linux') {
    bridge.postMessage('wails:runtime:ready')
    return () => { delete root.dataset['shell'] }
  }
  const abort = new AbortController()
  const { signal } = abort
  let armed = false

  win.addEventListener('mousedown', (event) => {
    armed = event.button === 0 && event.detail === 1 && isDragRegion(win, event.target)
  }, { capture: true, signal })
  win.addEventListener('mousemove', (event) => {
    if (!armed || (event.buttons & 1) === 0) return
    armed = false
    bridge.postMessage('wails:drag')
  }, { capture: true, signal })
  win.addEventListener('mouseup', () => { armed = false }, { capture: true, signal })
  win.addEventListener('mishu:window', (event) => {
    const detail = (event as CustomEvent<{ fullscreen?: boolean }>).detail
    if (detail.fullscreen === true) root.dataset['fullscreen'] = ''
    else delete root.dataset['fullscreen']
  }, { signal })
  win.addEventListener('dblclick', (event) => {
    if (!isDragRegion(win, event.target)) return
    event.preventDefault()
    bridge.postMessage(DOUBLE_CLICK_MESSAGE)
  }, { capture: true, signal })
  // Wails queues the shell's ExecJS until the page posts this; our page is served by the proxy, so Wails' own runtime never posts it.
  bridge.postMessage('wails:runtime:ready')

  return () => {
    abort.abort()
    delete root.dataset['shell']
    delete root.dataset['fullscreen']
  }
}
