import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    root: fileURLToPath(new URL('../../../..', import.meta.url)),
    projects: [
      { test: { name: 'formal-node', testTimeout: 60_000, include: ['apps/web/test/formal/**/*.prop.ts'] } },
      { test: { name: 'formal-dom', testTimeout: 60_000, environment: 'jsdom', include: ['apps/web/test/formal/**/*.prop.tsx'] } },
    ],
  },
})
