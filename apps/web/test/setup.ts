import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'
import { installResizeObserver } from './resize-observer.ts'

// Vitest runs without globals, so Testing Library cannot register its own cleanup.
afterEach(cleanup)

installResizeObserver()
