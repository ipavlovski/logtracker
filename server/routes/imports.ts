import { Hono } from 'hono'
import { listBatches, removeBatch } from '../lib/batches.ts'

// The files imported by hand (Settings → Imports): what each added, and taking one out again.
export const importRoutes = new Hono()
  .get('/imports', (c) => c.json({ imports: listBatches() }))
  // Removes every row the import added that is still there. Can be undone.
  .delete('/imports/:id', (c) => c.json(removeBatch(c.req.param('id'))))
