import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['web/**/*.test.ts', 'mcp/**/*.test.ts', 'scripts/**/*.test.ts', 'shared/**/*.test.ts'],
    // every test file gets its own data dir (see web/server/test-setup.ts)
    setupFiles: ['web/server/test-setup.ts'],
  },
})
