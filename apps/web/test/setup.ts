import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'
import { installIntersectionObserver, newTargetsStartNear } from './intersection-observer.ts'
import { installResizeObserver } from './resize-observer.ts'
import { installScrollIntoView } from './scroll-into-view.ts'

// Vitest runs without globals, so Testing Library cannot register its own cleanup.
afterEach(() => {
  cleanup()
  newTargetsStartNear(true)
})

installIntersectionObserver()
installResizeObserver()
installScrollIntoView()
