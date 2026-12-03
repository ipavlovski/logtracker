import { rmSync } from 'node:fs'

/**
 * For tests that point LOGTRACKER_DATA_DIR at a temp folder: writes the journal mirror's pending days, closes every
 * database (the app opens the tracker's and the logs'), then deletes the folder. Windows can't delete open files.
 */
export async function removeDataDir(dir: string) {
  const { flushJournalFiles } = await import('../logs/lib/journalFiles.ts')
  flushJournalFiles()
  ;(await import('./client.ts')).closeDb()
  ;(await import('./logs/client.ts')).closeDbs()
  rmSync(dir, { recursive: true, force: true })
}
