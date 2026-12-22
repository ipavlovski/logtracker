import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import path from 'node:path'
import { ASSETS_DIR } from '../db/logs/client.ts'
import { boardRoutes } from './routes/boards.ts'
import { captureRoutes } from './routes/captures.ts'
import { dayNoteRoutes } from './routes/dayNotes.ts'
import { entryRoutes } from './routes/entries.ts'
import { journalRoutes } from './routes/journal.ts'
import { nodeRoutes } from './routes/nodes.ts'
import { searchRoutes } from './routes/search.ts'
import { tagRoutes } from './routes/tags.ts'
import { transferRoutes } from './routes/transfer.ts'

// The Logs tab's API, mounted at /api/logs by server/app.ts.
export const logsRoutes = new Hono()
  .route('/', journalRoutes)
  .route('/', dayNoteRoutes)
  .route('/', entryRoutes)
  .route('/', nodeRoutes)
  .route('/', tagRoutes)
  .route('/', searchRoutes)
  .route('/', transferRoutes)
  .route('/', captureRoutes)
  .route('/', boardRoutes)

// Media pasted into the logs. Asset file names are server-generated uuids and never change, so cache them forever.
export const logsAssets = serveStatic({
  root: path.relative(process.cwd(), ASSETS_DIR),
  rewriteRequestPath: (p) => {
    const rel = p.slice('/assets'.length)
    return rel.split('/').some((seg) => seg === '..') ? '/__invalid__' : rel
  },
  onFound: (_p, c) => c.header('Cache-Control', 'public, max-age=31536000, immutable'),
})
