import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// Vitest runs without globals, so Testing Library cannot register its own cleanup. A hook left mounted keeps its timers running past the jsdom teardown.
afterEach(cleanup)
