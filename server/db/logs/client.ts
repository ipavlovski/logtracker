import { mkdirSync } from 'node:fs'
import { SEARCH_TABLES } from './searchIndex.ts'
import path from 'node:path'
import { applyPendingRestore } from '../backup.ts'
import { DATA_DIR, DB_DIR, ROOT } from '../paths.ts'
import { installUndo } from '../../lib/undo.ts'
import { openContentDb, openEventsDb } from './open.ts'

export { DATA_DIR, DB_DIR, ROOT }
// The logs' share of the data folder (server/db/paths.ts): db/content.db and db/events.db, journals/ (markdown
// mirror, one file per day), assets/ (pasted media).
export const JOURNALS_DIR = path.join(DATA_DIR, 'journals')
export const ASSETS_DIR = path.join(DATA_DIR, 'assets')

for (const dir of [DB_DIR, JOURNALS_DIR, ASSETS_DIR]) mkdirSync(dir, { recursive: true })
// A backup picked in Settings before the restart moves in before anything opens (whichever client loads first).
applyPendingRestore(DATA_DIR)

export const db = openContentDb(DB_DIR)
export const eventsDb = openEventsDb(DB_DIR)
// Changes made from the window can be undone (server/lib/undo.ts): entries, nodes, images, tags and categories. A
// day's notes are not (their editor has its own history); each row's journal day is noted, for the markdown mirror.
const dayOfEntry = (id: string) => `(SELECT date FROM entries WHERE id = ${id})`
installUndo({
  name: 'content',
  sqlite: db.$client,
  skip: ['day_notes', ...SEARCH_TABLES],
  dateOf: {
    entries: (r) => `${r}.date`,
    nodes: (r) => dayOfEntry(`${r}.entry_id`),
    entry_tags: (r) => dayOfEntry(`${r}.entry_id`),
    images: (r) => `(SELECT e.date FROM nodes n JOIN entries e ON e.id = n.entry_id WHERE n.id = ${r}.node_id)`,
  },
})

/** Closes both databases (before quitting, or before an update replaces the app). */
export function closeDbs() {
  db.$client.close()
  eventsDb.$client.close()
}
