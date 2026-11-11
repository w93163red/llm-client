import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts', 'apps/*/test/**/*.test.{ts,tsx}', 'packages/*/test/**/*.test.ts', 'plugins/*/test/**/*.test.ts'],
    passWithNoTests: true,
  },
})
