import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { vi } from 'vitest'
import type { LayoutId, LayoutSizes } from '@mishu/protocol'
import type { LayoutApi } from '../src/api/layout.ts'

export interface Write {
  readonly id: LayoutId
  readonly size: number | null
}

/** A layout api that keeps what was saved and records every write. */
export function recordingLayout(initial: LayoutSizes = {}) {
  let sizes: LayoutSizes = { ...initial }
  const writes: Write[] = []
  const layout: LayoutApi = {
    get: () => Promise.resolve({ ...sizes }),
    set: (id, size) => {
      writes.push({ id, size })
      const others = Object.entries(sizes).filter(([key]) => key !== id)
      sizes = Object.fromEntries(size === null ? others : [...others, [id, size]])
      return Promise.resolve()
    },
  }
  return { api: { layout }, writes }
}

type Box = { width: number; height: number }

const SIZE_PROPS = ['offsetWidth', 'offsetHeight'] as const

/**
 * jsdom has no layout. This gives chosen elements a size and runs the ResizeObserver callbacks of whoever watches them.
 * Call `restore` after the test.
 */
export function fakeBoxes() {
  const boxes = new Map<Element, Box>()
  const watchers = new Set<{ readonly callback: () => void; readonly targets: Set<Element> }>()
  const originals = SIZE_PROPS.map((name) => [name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)] as const)

  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get(this: Element) { return boxes.get(this)?.width ?? 0 } })
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get(this: Element) { return boxes.get(this)?.height ?? 0 } })
  vi.stubGlobal('ResizeObserver', class {
    private readonly watcher: { readonly callback: () => void; readonly targets: Set<Element> }
    constructor(callback: () => void) {
      this.watcher = { callback, targets: new Set() }
      watchers.add(this.watcher)
    }
    observe(target: Element) { this.watcher.targets.add(target) }
    disconnect() { watchers.delete(this.watcher) }
  })

  return {
    /** Sizes an element and tells its observers. */
    set(element: Element, box: Box) {
      boxes.set(element, box)
      for (const watcher of watchers) if (watcher.targets.has(element)) watcher.callback()
    },
    restore() {
      vi.unstubAllGlobals()
      for (const [name, descriptor] of originals) if (descriptor !== undefined) Object.defineProperty(HTMLElement.prototype, name, descriptor)
    },
  }
}

/** The declarations of one rule of a stylesheet under src/components, for the layout jsdom cannot compute. `selector` is the rule's selector text exactly as written. */
export function cssRule(file: string, selector: string): Record<string, string> {
  const css = readFileSync(join(import.meta.dirname, '../src/components', file), 'utf8')
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const found = new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`).exec(css)
  if (found === null) throw new Error(`no rule ${selector} in ${file}`)
  const declarations: Record<string, string> = {}
  for (const part of (found[1] ?? '').split(';')) {
    const colon = part.indexOf(':')
    if (colon > 0) declarations[part.slice(0, colon).trim()] = part.slice(colon + 1).trim()
  }
  return declarations
}
