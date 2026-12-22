import Database from 'better-sqlite3'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, copyFileSync } from 'node:fs'
import path from 'node:path'
import type { BackupDTO, BackupReason } from '../../shared/types.ts'
import { migrationsDir, type DbKind } from './paths.ts'

// Backups of the three databases: <data folder>/backups/<stamp>-<reason>/{tracker,content,events}.db plus backup.json.
// One is made before a new version migrates a database, once a day while the app runs, and on request (Settings).
// Restoring happens at the next start, before any database opens: the request leaves a marker here, and
// applyPendingRestore (called by the database clients) swaps the files in.
//
// Only the databases are covered: the files next to them (assets/, media/, gps/, journals/) are not copied.
//
// No database is opened on import, so tests and the start-up code can load this first.

export const DB_KINDS: readonly DbKind[] = ['tracker', 'content', 'events']
export type { BackupReason }
export type BackupInfo = BackupDTO

/** Automatic backups kept (daily and before-update together); manual and before-restore ones stay until deleted by hand. */
const KEEP_AUTOMATIC = 14
const RESTORE_MARKER = 'restore.json'
const NAME = /^(\d{8}-\d{6})-(manual|daily|before-update|before-restore)$/

export const backupsDir = (dataDir: string) => path.join(dataDir, 'backups')

const pad = (n: number) => String(n).padStart(2, '0')
function stamp(d = new Date()) {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

/** A folder for a new backup; a second one in the same second gets a later stamp. */
function newFolder(dataDir: string, reason: BackupReason): string {
  for (let t = Date.now(); ; t += 1000) {
    const dir = path.join(backupsDir(dataDir), `${stamp(new Date(t))}-${reason}`)
    if (existsSync(dir)) continue
    mkdirSync(dir, { recursive: true })
    return dir
  }
}

function writeInfo(dir: string, reason: BackupReason) {
  writeFileSync(path.join(dir, 'backup.json'), JSON.stringify({ createdAt: Date.now(), reason }, null, 2))
}

export function listBackups(dataDir: string): BackupInfo[] {
  const root = backupsDir(dataDir)
  if (!existsSync(root)) return []
  const out: BackupInfo[] = []
  for (const name of readdirSync(root)) {
    const m = NAME.exec(name)
    if (!m) continue
    const dir = path.join(root, name)
    const files = DB_KINDS.map((k) => path.join(dir, `${k}.db`)).filter((f) => existsSync(f))
    if (!files.length) continue
    let createdAt = statSync(dir).mtimeMs
    try {
      createdAt = (JSON.parse(readFileSync(path.join(dir, 'backup.json'), 'utf8')) as { createdAt: number }).createdAt
    } catch {
      // no backup.json (the backup was interrupted, or made by hand): the folder's own time
    }
    out.push({ name, createdAt, reason: m[2] as BackupReason, size: files.reduce((n, f) => n + statSync(f).size, 0) })
  }
  return out.sort((a, b) => b.createdAt - a.createdAt)
}

function prune(dataDir: string) {
  const automatic = listBackups(dataDir).filter((b) => b.reason === 'daily' || b.reason === 'before-update')
  for (const b of automatic.slice(KEEP_AUTOMATIC)) rmSync(path.join(backupsDir(dataDir), b.name), { recursive: true, force: true })
}

/** Copies the open databases into a new backup folder, without blocking them (SQLite's online backup). */
export async function createBackup(dataDir: string, dbs: Record<DbKind, Database.Database>, reason: BackupReason): Promise<BackupInfo> {
  const dir = newFolder(dataDir, reason)
  try {
    for (const kind of DB_KINDS) await dbs[kind].backup(path.join(dir, `${kind}.db`))
    writeInfo(dir, reason)
  } catch (err) {
    rmSync(dir, { recursive: true, force: true })
    throw err
  }
  prune(dataDir)
  return listBackups(dataDir).find((b) => b.name === path.basename(dir))!
}

/** True when the newest daily backup is older than a day (or there is none). */
export function dailyBackupDue(dataDir: string, now = Date.now()): boolean {
  const last = listBackups(dataDir).find((b) => b.reason === 'daily' || b.reason === 'manual')
  return !last || now - last.createdAt > 24 * 3_600_000
}

// ── before a migration ───────────────────────────────────────────────────────────────────────────────────────

// One folder per start: the three databases open one after another and each may have migrations to run.
let updateFolder: string | undefined

/** True when the database has been migrated before and this build has newer migrations for it. */
function migrationsPending(sqlite: Database.Database, kind: DbKind): boolean {
  const has = sqlite.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'`).get()
  if (!has) return false // a new database: nothing to lose
  const last = (sqlite.prepare('SELECT max(created_at) AS at FROM __drizzle_migrations').get() as { at: number | null }).at
  if (last === null) return false
  const journal = JSON.parse(readFileSync(path.join(migrationsDir(kind), 'meta', '_journal.json'), 'utf8')) as { entries: { when: number }[] }
  return journal.entries.some((e) => e.when > last)
}

/**
 * Called with a database just opened, before it is migrated: when migrations are about to run, the database is
 * copied to backups/<stamp>-before-update/ first. `dbDir` is the folder the database file is in (<data folder>/db).
 */
export function backupBeforeMigrating(sqlite: Database.Database, kind: DbKind, dbDir: string) {
  if (!migrationsPending(sqlite, kind)) return
  const dataDir = path.dirname(dbDir)
  updateFolder ??= newFolder(dataDir, 'before-update')
  // VACUUM INTO is synchronous and writes a consistent copy, WAL included.
  sqlite.prepare('VACUUM INTO ?').run(path.join(updateFolder, `${kind}.db`))
  writeInfo(updateFolder, 'before-update')
  prune(dataDir)
}

// ── restore ──────────────────────────────────────────────────────────────────────────────────────────────────

/** Asks for `name` to be restored at the next start. Throws when there is no such backup. */
export function requestRestore(dataDir: string, name: string) {
  if (!listBackups(dataDir).some((b) => b.name === name)) throw new Error('No such backup')
  writeFileSync(path.join(backupsDir(dataDir), RESTORE_MARKER), JSON.stringify({ name }))
}

/** The backup that will be restored at the next start, if one was asked for. */
export function pendingRestore(dataDir: string): string | null {
  try {
    return (JSON.parse(readFileSync(path.join(backupsDir(dataDir), RESTORE_MARKER), 'utf8')) as { name: string }).name
  } catch {
    return null
  }
}

export function cancelRestore(dataDir: string) {
  rmSync(path.join(backupsDir(dataDir), RESTORE_MARKER), { force: true })
}

/**
 * Puts a requested backup in place of the databases. Called before any database opens (server/db/client.ts and
 * server/db/logs/client.ts; the second call finds nothing to do). The databases as they were go to a
 * before-restore backup first, so a restore can itself be undone.
 */
export function applyPendingRestore(dataDir: string): string | null {
  const marker = path.join(backupsDir(dataDir), RESTORE_MARKER)
  if (!existsSync(marker)) return null
  let name: string
  try {
    name = (JSON.parse(readFileSync(marker, 'utf8')) as { name: string }).name
  } finally {
    // Removed first: a restore that fails must not be retried at every start.
    rmSync(marker, { force: true })
  }
  const from = path.join(backupsDir(dataDir), name)
  if (!NAME.test(name) || !existsSync(from)) return null
  const dbDir = path.join(dataDir, 'db')
  mkdirSync(dbDir, { recursive: true })

  const keep = newFolder(dataDir, 'before-restore')
  for (const kind of DB_KINDS) {
    const live = path.join(dbDir, `${kind}.db`)
    if (!existsSync(live)) continue
    const sqlite = new Database(live)
    try {
      sqlite.prepare('VACUUM INTO ?').run(path.join(keep, `${kind}.db`))
    } finally {
      sqlite.close()
    }
  }
  writeInfo(keep, 'before-restore')

  for (const kind of DB_KINDS) {
    const src = path.join(from, `${kind}.db`)
    if (!existsSync(src)) continue
    const live = path.join(dbDir, `${kind}.db`)
    for (const f of [live, `${live}-wal`, `${live}-shm`]) rmSync(f, { force: true })
    copyFileSync(src, live)
  }
  console.log(`backup ${name} restored; the databases as they were are in ${path.basename(keep)}`)
  return name
}
