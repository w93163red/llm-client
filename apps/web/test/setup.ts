import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'
import { clearOpenStates } from '../src/state/disclosure.tsx'
import { installIntersectionObserver, newTargetsStartNear } from './intersection-observer.ts'
import { installResizeObserver } from './resize-observer.ts'

// Vitest runs without globals, so Testing Library cannot register its own cleanup.
afterEach(() => {
  cleanup()
  clearOpenStates()
  newTargetsStartNear(true)
})

installIntersectionObserver()
installResizeObserver()
