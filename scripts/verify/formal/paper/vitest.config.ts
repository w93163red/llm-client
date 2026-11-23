import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    root: `${import.meta.dirname}/../../../..`,
    include: ['scripts/verify/formal/paper/*.prop.ts'],
  },
})
