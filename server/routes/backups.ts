import { Hono } from 'hono'
import { cancelRestore, createBackup, listBackups, pendingRestore, requestRestore } from '../db/backup.ts'
import { DATA_DIR, db } from '../db/client.ts'
import { db as logsDb, eventsDb } from '../db/logs/client.ts'
import { bad } from '../lib/validate.ts'

// Backups of the three databases (server/db/backup.ts), for Settings → Data.

/** The open databases, for a backup made while the app runs. */
export const openDatabases = () => ({ tracker: db.$client, content: logsDb.$client, events: eventsDb.$client })

export const backupRoutes = new Hono()
  .get('/backups', (c) => c.json({ backups: listBackups(DATA_DIR), restoring: pendingRestore(DATA_DIR) }))
  .post('/backups', async (c) => c.json({ backup: await createBackup(DATA_DIR, openDatabases(), 'manual') }, 201))
  // Takes effect at the next start: the databases can't be replaced while they are open.
  .post('/backups/:name/restore', (c) => {
    try {
      requestRestore(DATA_DIR, c.req.param('name'))
    } catch (err) {
      bad((err as Error).message)
    }
    return c.json({ ok: true })
  })
  .delete('/backups/restore', (c) => {
    cancelRestore(DATA_DIR)
    return c.json({ ok: true })
  })
