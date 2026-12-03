# youtube-lib

See README.md for what it is and how it runs.

- After changing code, run `pnpm typecheck && pnpm test`.
- The install at ~/apps/logtracker (branch `deploy`) only changes through `pnpm release:web`, run at the repo root from `dev`. Don't edit it or its `data/`.
- Schema changes: edit `web/server/db/schema.ts`, then `pnpm db:generate`. Migrations apply on startup.
- The MCP server (`mcp/server.ts`) writes to stdout only through the protocol; log to stderr.
