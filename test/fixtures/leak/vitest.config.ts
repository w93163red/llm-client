import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['*.fixture.ts'],
    setupFiles: ['../../support/no-leaked-children.ts'],
  },
})
