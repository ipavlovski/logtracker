import { desc, eq } from 'drizzle-orm'
import { newId } from '../../shared/id.ts'
import type { ImportBatchDTO } from '../../shared/types.ts'
import type { ItemKind } from '../../shared/taxonomy.ts'
import { db } from '../db/client.ts'
import { events, importBatches, messages, transactions, ytWatches } from '../db/schema.ts'
import { dropItems } from './taxonomy.ts'
import { notFound } from './validate.ts'

// Imports made by hand, each a batch: the rows a file added carry its id, so a file imported by mistake (the wrong
// account, someone else's backup) can be taken out again whole. Background scans (Chrome, AI chats, GPS) are not
// batches: they read what is on the machine, and would read it again.

export type BatchKind = ImportBatchDTO['kind']

const ROWS = {
  comms: { table: messages, kind: 'message' },
  finance: { table: transactions, kind: 'transaction' },
  youtube: { table: ytWatches, kind: 'youtube' },
  calendar: { table: events, kind: 'event' },
} as const satisfies Record<BatchKind, { table: unknown; kind: ItemKind }>

const TABLE: Record<BatchKind, string> = { comms: 'messages', finance: 'transactions', youtube: 'yt_watches', calendar: 'events' }

/** An id for the rows of an import about to be made. Nothing is recorded until `recordBatch`. */
export const newBatchId = () => newId()

/** Records the import once it is known to have added something. */
export function recordBatch(id: string, kind: BatchKind, name: string, added: number) {
  if (added > 0) db.insert(importBatches).values({ id, kind, name: name.slice(0, 200), at: Date.now(), added }).run()
}

/** Imports, newest first, with how many of their rows are still there. */
export function listBatches(): ImportBatchDTO[] {
  return db
    .select()
    .from(importBatches)
    .orderBy(desc(importBatches.at))
    .all()
    .map((b) => ({ ...b, left: (db.$client.prepare(`SELECT count(*) AS n FROM ${TABLE[b.kind]} WHERE batch_id = ?`).get(b.id) as { n: number }).n }))
}

/** Takes an import out: the rows it added (as they are now, edits included), their tags, and its record. */
export function removeBatch(id: string): { removed: number } {
  const b = db.select().from(importBatches).where(eq(importBatches.id, id)).get() ?? notFound('import')
  const { table, kind } = ROWS[b.kind]
  let removed = 0
  db.transaction(() => {
    const ids = db.select({ id: table.id }).from(table).where(eq(table.batchId, id)).all().map((r) => r.id)
    removed = ids.length
    db.delete(table).where(eq(table.batchId, id)).run()
    db.delete(importBatches).where(eq(importBatches.id, id)).run()
    dropItems(kind, ids)
  })
  return { removed }
}
