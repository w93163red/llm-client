import { join } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: [
      {
        test: {
          name: 'node',
          setupFiles: ['test/support/no-leaked-children.ts'],
          include: ['test/**/*.test.ts', 'apps/*/test/**/*.test.ts', 'packages/*/test/**/*.test.ts', 'plugins/*/test/**/*.test.ts'],
        },
      },
      {
        resolve: { alias: { '@': join(import.meta.dirname, 'apps/web/src') } },
        test: {
          name: 'dom',
          environment: 'jsdom',
          setupFiles: ['apps/web/test/setup.ts'],
          include: ['apps/*/test/**/*.test.tsx'],
        },
      },
    ],
  },
})
