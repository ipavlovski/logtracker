import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: { assetsDir: 'static' },
  server: {
    port: 5175,
    proxy: {
      '/api': 'http://127.0.0.1:3012',
      '/lc': 'http://127.0.0.1:3012',
    },
  },
  test: {
    // Windows CI runs the migration tests slower than 5 s.
    testTimeout: 30_000,
    include: ['server/**/*.test.ts', 'shared/**/*.test.ts', 'src/**/*.test.ts', 'electron/**/*.test.ts', 'mcp/**/*.test.ts', 'scripts/**/*.test.ts'],
  },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} as any)
