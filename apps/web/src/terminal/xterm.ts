import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import type { ITerminalOptions, ITheme } from '@xterm/xterm'

const DARK_ANSI: ITheme = {
  black: '#3b3d42', red: '#f25a5a', green: '#4ed17e', yellow: '#e5c07b', blue: '#7aaaff', magenta: '#c792ea', cyan: '#56d4dd', white: '#cfd3d6',
  brightBlack: '#81858c', brightRed: '#ff8080', brightGreen: '#7ee2a0', brightYellow: '#f0d399', brightBlue: '#9dc0ff', brightMagenta: '#dcb0f5', brightCyan: '#85e3ea', brightWhite: '#f9fafb',
}

const LIGHT_ANSI: ITheme = {
  black: '#0f1115', red: '#c4262e', green: '#16783a', yellow: '#8a6200', blue: '#2b5fcf', magenta: '#a03fb8', cyan: '#0b7f8c', white: '#61666b',
  brightBlack: '#81858c', brightRed: '#e5484d', brightGreen: '#1f9d4d', brightYellow: '#a87800', brightBlue: '#4176e6', brightMagenta: '#b955d1', brightCyan: '#1a9aa8', brightWhite: '#adb2b8',
}

function prefersDark(): boolean {
  const root = document.documentElement.dataset['theme']
  if (root === 'dark') return true
  if (root === 'light') return false
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches
}

export function themeFor(container: HTMLElement): ITheme {
  const style = getComputedStyle(container)
  return {
    ...(prefersDark() ? DARK_ANSI : LIGHT_ANSI),
    background: style.backgroundColor,
    foreground: style.color,
    cursor: style.color,
    selectionBackground: prefersDark() ? 'rgba(122, 170, 255, .35)' : 'rgba(65, 118, 230, .25)',
  }
}

export interface MountedTerminal {
  readonly term: Terminal
  fit(): void
  dispose(): void
}

export function mountTerminal(container: HTMLElement, options: ITerminalOptions): MountedTerminal {
  const term = new Terminal({
    fontFamily: getComputedStyle(container).getPropertyValue('--font-mono') || 'monospace',
    fontSize: 12,
    lineHeight: 1.25,
    scrollback: 5000,
    theme: themeFor(container),
    ...options,
  })
  const fitAddon = new FitAddon()
  term.loadAddon(fitAddon)
  term.open(container)
  const fit = () => {
    if (container.clientWidth > 0 && container.clientHeight > 0) fitAddon.fit()
  }
  fit()
  const resizeObserver = new ResizeObserver(fit)
  resizeObserver.observe(container)
  const retheme = () => { term.options.theme = themeFor(container) }
  const media = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null
  media?.addEventListener('change', retheme)
  const themeObserver = new MutationObserver(retheme)
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  return {
    term,
    fit,
    dispose() {
      resizeObserver.disconnect()
      themeObserver.disconnect()
      media?.removeEventListener('change', retheme)
      term.dispose()
    },
  }
}
