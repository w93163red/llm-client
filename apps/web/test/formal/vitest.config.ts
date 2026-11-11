import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    root: fileURLToPath(new URL('../../../..', import.meta.url)),
    projects: [
      { test: { name: 'formal-node', include: ['apps/web/test/formal/**/*.prop.ts'] } },
      { test: { name: 'formal-dom', environment: 'jsdom', include: ['apps/web/test/formal/**/*.prop.tsx'] } },
    ],
  },
})
