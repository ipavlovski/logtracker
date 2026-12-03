import { app, clipboard, dialog, utilityProcess, type BrowserWindow, type OpenDialogOptions } from 'electron'
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { today } from '../../shared/dates.ts'
import type { ActionResult, ClipboardFile, TransferProgress } from '../../shared/desktop.ts'

// The logs' share of the desktop app: export zips, importing one, and files pasted from the clipboard.
//
// An import can't write into the open data folder (the server holds content.db), so it is built in
// <data>/.logs-import by a utility process, and the app restarts; adoptImportedLogs, run before the server opens the
// databases, moves it into place. Logs files it would replace are moved aside, never deleted.

const STAGING = '.logs-import'
/** The logs' files in the data folder (server/db/paths.ts); tracker.db and the tracker's files stay. */
const LOGS_FILES = ['db/content.db', 'db/content.db-wal', 'db/content.db-shm', 'db/events.db', 'db/events.db-wal', 'db/events.db-shm', 'journals', 'assets']

/** Taskbar progress plus the page's own indicator; null clears both. */
export function progress(w: BrowserWindow | undefined, p: TransferProgress | null) {
  if (!w || w.isDestroyed()) return
  w.setProgressBar(p ? (p.phase === 'tables' ? 0.02 : p.done / Math.max(1, p.total)) : -1)
  if (p) w.webContents.send('transfer-progress', p)
}

export async function exportLogs(win: BrowserWindow | undefined, opts: { assets?: boolean } = {}): Promise<ActionResult> {
  const saveOpts = {
    title: 'Export logs',
    defaultPath: path.join(app.getPath('documents'), `logs-${today()}.zip`),
    filters: [{ name: 'Logs export', extensions: ['zip'] }],
  }
  const r = await (win ? dialog.showSaveDialog(win, saveOpts) : dialog.showSaveDialog(saveOpts))
  if (r.canceled || !r.filePath) return { ok: false, cancelled: true }
  const file = r.filePath
  // Already loaded by the server, so these resolve to its open databases.
  const { db, eventsDb, DATA_DIR } = await import('../../server/db/logs/client.ts')
  const { exportTo } = await import('../../server/logs/lib/transfer/export.ts')
  try {
    await exportTo(createWriteStream(file), { db, eventsDb, dataDir: DATA_DIR }, { ...opts, onProgress: (p) => progress(win, p) })
    return { ok: true }
  } catch (err) {
    rmSync(file, { force: true })
    await message(win, 'The export failed.', (err as Error).message, 'error')
    return { ok: false, error: (err as Error).message }
  } finally {
    progress(win, null)
  }
}

/** Picks an export zip and builds it next to the logs; true when the app should restart to take it in. */
export async function importLogs(win: BrowserWindow | undefined, dataDir: string): Promise<ActionResult> {
  // Loaded when used: main.ts imports this module before the server (and its database modules) may load.
  const { libraryNotEmpty } = await import('../../server/logs/lib/transfer/import.ts')
  const problem = libraryNotEmpty(dataDir)
  if (problem) {
    await message(win, `Exports import only while the logs are empty, and ${problem.replace(/^it /, 'they ')}.`, 'Nothing was changed.')
    return { ok: false, error: problem }
  }
  const opts: OpenDialogOptions = { title: 'Import a logs export', filters: [{ name: 'Logs export', extensions: ['zip'] }], properties: ['openFile'] }
  const r = await (win ? dialog.showOpenDialog(win, opts) : dialog.showOpenDialog(opts))
  const zip = r.canceled ? undefined : r.filePaths[0]
  if (!zip) return { ok: false, cancelled: true }

  const staging = path.join(dataDir, STAGING)
  rmSync(staging, { recursive: true, force: true })
  mkdirSync(staging, { recursive: true })
  try {
    await runImport({ zip, dataDir: staging }, (p) => progress(win, p))
  } catch (err) {
    rmSync(staging, { recursive: true, force: true })
    await message(win, 'The import failed.', (err as Error).message, 'error')
    return { ok: false, error: (err as Error).message }
  } finally {
    progress(win, null)
  }
  return { ok: true }
}

/** At startup, before the databases open: moves a finished import into the data folder. */
export function adoptImportedLogs(dataDir: string) {
  const staging = path.join(dataDir, STAGING)
  if (!existsSync(path.join(staging, 'db', 'content.db'))) {
    rmSync(staging, { recursive: true, force: true })
    return
  }
  const aside = path.join(dataDir, `logs-before-import-${new Date().toISOString().replace(/[:.]/g, '-')}`)
  for (const rel of LOGS_FILES) {
    const cur = path.join(dataDir, rel)
    if (!existsSync(cur)) continue
    mkdirSync(path.dirname(path.join(aside, rel)), { recursive: true })
    renameSync(cur, path.join(aside, rel))
  }
  for (const rel of LOGS_FILES) {
    const next = path.join(staging, rel)
    if (!existsSync(next)) continue
    mkdirSync(path.dirname(path.join(dataDir, rel)), { recursive: true })
    renameSync(next, path.join(dataDir, rel))
  }
  rmSync(staging, { recursive: true, force: true })
  console.log(`logs: took in an import (the previous logs files are in ${aside})`)
}

/** Imports in a utility process (see importWorker.ts): a full export is many GB, and importFrom is synchronous. */
function runImport(job: { zip: string; dataDir: string }, onProgress: (p: TransferProgress) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = utilityProcess.fork(path.join(import.meta.dirname, 'import-worker.js'), [], { serviceName: 'Logs import', stdio: 'inherit' })
    child.on('message', (m: { type: 'progress'; progress: TransferProgress } | { type: 'done'; warnings: string[] } | { type: 'error'; message: string }) => {
      if (m.type === 'progress') onProgress(m.progress)
      else if (m.type === 'done') {
        for (const w of m.warnings) console.warn(`import: ${w}`)
        resolve()
      } else reject(new Error(m.message))
    })
    // Settles nothing once done/error arrived; catches a crash.
    child.on('exit', (code) => reject(new Error(`the import stopped unexpectedly (exit code ${code})`)))
    child.postMessage(job)
  })
}

function message(win: BrowserWindow | undefined, msg: string, detail: string, type: 'warning' | 'error' = 'warning') {
  const opts = { type, message: msg, detail }
  return win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts)
}

// ── files pasted from the clipboard ─────────────────────────────────────────

const MEDIA_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
}
const MAX_CLIPBOARD_FILE = 500 * 1024 * 1024

// Windows keeps a copied file's path as the raw FileNameW format (UTF-16, null-terminated); elsewhere a file:// uri-list.
const FILE_NAME_W = 'electron application/osclipboard;format="FileNameW"'

async function clipboardPath(): Promise<string> {
  for (const item of await clipboard.read()) {
    try {
      if (process.platform === 'win32') {
        const raw = Buffer.from(await ((await item.getType(FILE_NAME_W)) as Blob).arrayBuffer())
        return raw.toString('utf16le').replace(/\0.*$/s, '')
      }
      if (item.types.includes('text/uri-list')) {
        const uri = (await ((await item.getType('text/uri-list')) as Blob).text()).split(/\r?\n/)[0]?.trim() ?? ''
        if (uri.startsWith('file:')) return fileURLToPath(uri)
      }
    } catch {
      // Not on this item.
    }
  }
  return ''
}

/** The file a copy in Explorer (or ShareX's "copy file to clipboard") left on the clipboard, if it is an image or video. */
export async function clipboardFile(): Promise<ClipboardFile | null> {
  const file = await clipboardPath()
  const type = MEDIA_TYPES[path.extname(file).slice(1).toLowerCase()]
  if (!file || !type) return null
  try {
    if ((await stat(file)).size > MAX_CLIPBOARD_FILE) return null
    return { name: path.basename(file), type, data: await readFile(file) }
  } catch {
    return null
  }
}
