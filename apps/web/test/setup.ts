import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'
import { installIntersectionObserver, newTargetsStartNear } from './intersection-observer.ts'
import { installResizeObserver } from './resize-observer.ts'

// Vitest runs without globals, so Testing Library cannot register its own cleanup.
afterEach(() => {
  cleanup()
  newTargetsStartNear(true)
})

installIntersectionObserver()
installResizeObserver()

// jsdom has no layout, so cmdk's scroll of the highlighted row has nothing to call.
Object.defineProperty(Element.prototype, 'scrollIntoView', { value: () => undefined, configurable: true, writable: true })
