import { mkdirSync } from 'node:fs'
import { applyPendingRestore } from './backup.ts'
import { openTrackerDb } from './open.ts'
import { DATA_DIR, DB_DIR, ROOT } from './paths.ts'

export { DATA_DIR, DB_DIR, ROOT }

mkdirSync(DB_DIR, { recursive: true })
// A backup picked in Settings before the restart moves in before anything opens.
applyPendingRestore(DATA_DIR)

export const db = openTrackerDb(DB_DIR)

/** Closes the database (before quitting, or before an update replaces the app). */
export function closeDb() {
  db.$client.close()
}
