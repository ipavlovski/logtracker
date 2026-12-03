import node from '@astrojs/node'
import react from '@astrojs/react'
import { defineConfig } from 'astro/config'

// The page lives in web/pages; the API is the Hono app in web/server, reached through the catch-all
// web/pages/[...hono].ts.
export default defineConfig({
  srcDir: './web',
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  integrations: [react()],
  server: { port: 5190 },
  devToolbar: { enabled: false },
  vite: {
    // A native module; load it from node_modules rather than bundling it.
    ssr: { external: ['better-sqlite3'] },
    // The MCP server and the scans write data/ while the dev server runs.
    server: { watch: { ignored: ['**/data/**'] } },
  },
})
