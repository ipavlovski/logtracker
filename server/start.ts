import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import type { Context } from 'hono'
import path from 'node:path'
import { app } from './app.ts'
import { createBackup, dailyBackupDue } from './db/backup.ts'
import { closeDb, DATA_DIR, db } from './db/client.ts'
import { closeDbs as closeLogsDbs, db as logsDb } from './db/logs/client.ts'
import { dayNotes, entries } from './db/logs/content-schema.ts'
import { startRecorder, stopRecorder, type ActivityRecorder } from './lib/activity.ts'
import { scanLocal } from './lib/ai/importer.ts'
import { setClaudeWeb, type ClaudeWebClient } from './lib/ai/claudeWeb.ts'
import { scanChrome } from './lib/digital/chrome.ts'
import { setSecretBox, type SecretBox } from './lib/gdrive/auth.ts'
import { fillChannels } from './lib/digital/youtube.ts'
import { autoReady, importNew } from './lib/gps/drive.ts'
import { scanGps } from './lib/gps/scan.ts'
import { stopJobs } from './lib/jobs/run.ts'
import { rehashMessages } from './lib/comms/comms.ts'
import { moveCategoriesToTags } from './lib/finance/finance.ts'
import { sweepMedia } from './lib/taskMedia.ts'
import { allowDevOrigins } from './lib/guard.ts'
import { openDatabases } from './routes/backups.ts'
import { adoptPages } from './logs/lib/captures.ts'
import { restoreRemoved, sweepAssets } from './logs/lib/media.ts'
import { flushJournalFiles, refreshMirror } from './logs/lib/journalFiles.ts'

// Starts the API (and, given staticDir, the built web app) plus the background jobs. Shared by the dev server
// (server/index.ts) and the desktop app, which runs it inside Electron's main process.

// GPS files from Google Drive: GPSLogger uploads on its own schedule, so every half hour is plenty.
const GPS_DRIVE_SYNC_MS = 30 * 60_000
// Chrome history and AI chats: the digital activity tab should be close to current whenever it's opened.
const DIGITAL_SYNC_MS = 15 * 60_000
// How often to look whether the daily backup is due.
const BACKUP_CHECK_MS = 60 * 60_000

export interface StartOptions {
  port: number
  /** Built web app (vite's dist/) to serve next to the API. */
  staticDir?: string
  /** Seconds since the last keyboard/mouse input; given (by the desktop app), activity is recorded. */
  idleSeconds?: () => number
  /** The claude.ai session the desktop app signs in to; given, the AI scan syncs claude.ai chats. */
  claudeWeb?: ClaudeWebClient
  /** Encrypts the Google Drive login on disk (the desktop app: Electron's safeStorage). */
  secrets?: SecretBox
  /** Off for tests: no background imports. */
  background?: boolean
}

export interface RunningServer {
  port: number
  /** Set when recording activity, for the desktop app to report screen locks, sleep and pauses. */
  activity?: ActivityRecorder
  /** Stops the jobs and the server, writes pending journal files and closes the databases. */
  stop(): Promise<void>
}

const warn = (what: string) => (err: Error) => console.warn(`${what}: ${err.message}`)

export function startServer({ port, staticDir, idleSeconds, claudeWeb, secrets, background = true }: StartOptions): Promise<RunningServer> {
  setClaudeWeb(claudeWeb)
  setSecretBox(secrets)
  // Serving the built app, its page is the only one that may call the API; otherwise Vite's dev page may too.
  allowDevOrigins(!staticDir)
  if (staticDir) {
    const root = path.relative(process.cwd(), staticDir)
    // Built files under static/ have content hashes in their names, so they never change. Everything else (the
    // page itself) must be re-checked, or an updated app keeps showing the old page from the browser cache.
    const onFound = (file: string, c: Context) =>
      c.header('Cache-Control', /[\\/]static[\\/]/.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache')
    app.use('/*', serveStatic({ root, onFound }))
    app.get('*', serveStatic({ path: path.join(root, 'index.html'), onFound }))
  }

  // Logs: the markdown mirror is derived from the database, rebuilt when it is missing (e.g. after a data import) or
  // older; bookmarks of a site that has a handler since (a Marketplace listing) become what the handler makes them.
  refreshMirror(() => [...logsDb.selectDistinct({ date: entries.date }).from(entries).all(), ...logsDb.select({ date: dayNotes.date }).from(dayNotes).all()].map((d) => d.date))
  // Files of task media deleted in an earlier run: nothing can undo those deletes any more.
  const swept = sweepMedia()
  if (swept) console.log(`tasks: ${swept} file(s) of deleted media removed`)
  // The same for the Logs' and the boards' images: to a folder they are deleted from a month later. Files a restored
  // backup points to again come back out of it first.
  const back = restoreRemoved()
  if (back) console.log(`assets: ${back} removed file(s) put back (they are in use again)`)
  const assets = sweepAssets()
  if (assets.moved || assets.deleted) console.log(`assets: ${assets.moved} file(s) no image points to set aside, ${assets.deleted} deleted after 30 days`)
  // Messages imported before 0.5 get the hashes imports are told apart by now (once).
  const spend = moveCategoriesToTags()
  if (spend) console.log(`finance: the categories of ${spend} transaction(s) became spend/… tags`)
  const rehash = rehashMessages()
  if (rehash.rehashed) console.log(`comms: ${rehash.rehashed} message(s) rehashed${rehash.merged ? `, ${rehash.merged} in twice under an old contact name removed` : ''}`)
  const adopted = adoptPages()
  if (adopted) console.log(`bookmarks: ${adopted} page(s) taken by their site's handler`)

  const timers: NodeJS.Timeout[] = []
  const every = (ms: number, fn: () => void) => {
    const t = setInterval(fn, ms)
    t.unref()
    timers.push(t)
  }

  if (background) {
    // GPS days dropped into the gps folder while the app was off, then new ones from Google Drive.
    const gpsDriveTick = () => {
      if (autoReady()) importNew().then((r) => r.downloaded && console.log(`gps drive: ${r.downloaded} file(s) imported`), warn('gps drive import'))
    }
    scanGps()
      .then((r) => r.processed && console.log(`gps: ${r.processed} day(s) classified`), warn('gps scan'))
      .finally(gpsDriveTick)
    every(GPS_DRIVE_SYNC_MS, gpsDriveTick)

    const digitalTick = () => {
      scanChrome()
        .then((r) => {
          if (r.added) console.log(`chrome: ${r.added} visit(s)`)
          for (const e of r.errors) console.warn(`chrome history: ${e}`)
          return fillChannels()
        })
        .catch(warn('chrome history'))
      scanLocal().catch(warn('ai scan'))
    }
    // A backup of the databases once a day (server/db/backup.ts); the app usually runs for days.
    const backupTick = () => {
      if (dailyBackupDue(DATA_DIR)) createBackup(DATA_DIR, openDatabases(), 'daily').then((b) => console.log(`backup: ${b.name}`), warn('backup'))
    }
    setTimeout(backupTick, 60_000).unref()
    every(BACKUP_CHECK_MS, backupTick)

    // A moment after start, so the window comes up first.
    setTimeout(digitalTick, 10_000).unref()
    every(DIGITAL_SYNC_MS, digitalTick)
  }

  const activity = idleSeconds && startRecorder(db, idleSeconds)

  return new Promise((resolve, reject) => {
    // Bound to 127.0.0.1 explicitly: Google Drive's login redirect uses that address, and WSL only
    // forwards a Linux 127.0.0.1 listener to Windows' 127.0.0.1 (an IPv6 "::" one becomes [::1] only).
    const server = serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => {
      console.log(`API listening on http://127.0.0.1:${port}`)
      server.off('error', reject)
      let stopped: Promise<void> | undefined
      resolve({
        port,
        activity,
        stop: () =>
          (stopped ??= new Promise<void>((done) => {
            for (const t of timers) clearInterval(t)
            stopRecorder()
            stopJobs()
            flushJournalFiles()
            server.close(() => {
              closeDb()
              closeLogsDbs()
              done()
            })
            // Open keep-alive connections would hold close() back.
            ;(server as { closeAllConnections?: () => void }).closeAllConnections?.()
          })),
      })
    })
    server.once('error', reject)
  })
}
