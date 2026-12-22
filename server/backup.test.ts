import Database from 'better-sqlite3'
import { Hono } from 'hono'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { applyPendingRestore, backupBeforeMigrating, backupsDir, createBackup, DB_KINDS, listBackups, pendingRestore, requestRestore } from './db/backup.ts'
import { openTrackerDb } from './db/open.ts'
import type { DbKind } from './db/paths.ts'
import { allowDevOrigins, localOnly } from './lib/guard.ts'

const root = mkdtempSync(path.join(os.tmpdir(), 'logtracker-backup-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

/** A data folder with three one-table databases holding `value`. */
function dataFolder(name: string, value: number) {
  const dataDir = path.join(root, name)
  mkdirSync(path.join(dataDir, 'db'), { recursive: true })
  const dbs = Object.fromEntries(
    DB_KINDS.map((k) => {
      const db = new Database(path.join(dataDir, 'db', `${k}.db`))
      db.pragma('journal_mode = WAL')
      db.exec('CREATE TABLE t (v INTEGER)')
      db.prepare('INSERT INTO t VALUES (?)').run(value)
      return [k, db]
    }),
  ) as Record<DbKind, Database.Database>
  return { dataDir, dbs, close: () => DB_KINDS.forEach((k) => dbs[k].close()) }
}

const valueIn = (file: string) => {
  const db = new Database(file, { readonly: true })
  try {
    return (db.prepare('SELECT v FROM t').get() as { v: number }).v
  } finally {
    db.close()
  }
}

describe('backups', () => {
  it('copies the three open databases and lists the backup', async () => {
    const f = dataFolder('copy', 1)
    const b = await createBackup(f.dataDir, f.dbs, 'manual')
    f.close()
    expect(b.reason).toBe('manual')
    expect(b.size).toBeGreaterThan(0)
    expect(listBackups(f.dataDir).map((x) => x.name)).toEqual([b.name])
    for (const k of DB_KINDS) expect(valueIn(path.join(backupsDir(f.dataDir), b.name, `${k}.db`))).toBe(1)
  })

  it('keeps the newest 14 automatic backups, and every manual one', async () => {
    const f = dataFolder('prune', 1)
    const manual = await createBackup(f.dataDir, f.dbs, 'manual')
    for (let i = 0; i < 16; i++) await createBackup(f.dataDir, f.dbs, 'daily')
    f.close()
    const all = listBackups(f.dataDir)
    expect(all.filter((b) => b.reason === 'daily')).toHaveLength(14)
    expect(all.some((b) => b.name === manual.name)).toBe(true)
  })

  it('restores a backup at the next start, keeping what it replaces', async () => {
    const f = dataFolder('restore', 1)
    const b = await createBackup(f.dataDir, f.dbs, 'manual')
    for (const k of DB_KINDS) f.dbs[k].prepare('UPDATE t SET v = 2').run()
    f.close()

    expect(() => requestRestore(f.dataDir, 'no-such-backup')).toThrow()
    expect(applyPendingRestore(f.dataDir)).toBeNull()
    requestRestore(f.dataDir, b.name)
    expect(pendingRestore(f.dataDir)).toBe(b.name)

    expect(applyPendingRestore(f.dataDir)).toBe(b.name)
    expect(pendingRestore(f.dataDir)).toBeNull()
    for (const k of DB_KINDS) expect(valueIn(path.join(f.dataDir, 'db', `${k}.db`))).toBe(1)
    const kept = listBackups(f.dataDir).find((x) => x.reason === 'before-restore')!
    for (const k of DB_KINDS) expect(valueIn(path.join(backupsDir(f.dataDir), kept.name, `${k}.db`))).toBe(2)
    // Only once: the second database client to load finds nothing to do.
    expect(applyPendingRestore(f.dataDir)).toBeNull()
  })

  it('backs a database up before migrations run on it, but not a new one', () => {
    const dataDir = path.join(root, 'migrate')
    const dbDir = path.join(dataDir, 'db')
    mkdirSync(dbDir, { recursive: true })
    const db = openTrackerDb(dbDir)
    // A new database was migrated from nothing: no backup.
    expect(existsSync(backupsDir(dataDir))).toBe(false)

    // As if the last migrations it ran were older than the ones this build has.
    db.$client.prepare('UPDATE __drizzle_migrations SET created_at = 1').run()
    backupBeforeMigrating(db.$client, 'tracker', dbDir)
    db.$client.close()
    const [b] = listBackups(dataDir)
    expect(b?.reason).toBe('before-update')
    expect(existsSync(path.join(backupsDir(dataDir), b!.name, 'tracker.db'))).toBe(true)
  })
})

describe('the local-only guard', () => {
  const app = new Hono().use('*', localOnly).post('/api/x', (c) => c.json({ ok: true }))
  const post = async (url: string, origin?: string) => (await app.request(url, { method: 'POST', headers: origin ? { origin } : undefined })).status

  it('answers programs and its own page', async () => {
    expect(await post('http://127.0.0.1:3012/api/x')).toBe(200)
    expect(await post('http://localhost/api/x')).toBe(200)
    expect(await post('http://127.0.0.1:3012/api/x', 'http://127.0.0.1:3012')).toBe(200)
    expect(await post('http://127.0.0.1:3012/api/x', 'chrome-extension://abcdefghijklmnop')).toBe(200)
  })

  it('refuses other sites, and other hosts pointed at this machine', async () => {
    expect(await post('http://127.0.0.1:3012/api/x', 'https://example.com')).toBe(403)
    expect(await post('http://127.0.0.1:3012/api/x', 'null')).toBe(403)
    expect(await post('http://evil.example:3012/api/x')).toBe(403)
  })

  it('lets the dev page in only while the built app is not being served', async () => {
    allowDevOrigins(true)
    expect(await post('http://localhost:5175/api/x', 'http://localhost:5175')).toBe(200)
    expect(await post('http://127.0.0.1:3012/api/x', 'http://localhost:5175')).toBe(200)
    allowDevOrigins(false)
    expect(await post('http://127.0.0.1:3012/api/x', 'http://localhost:5175')).toBe(403)
    expect(await post('http://127.0.0.1:3012/api/x', 'http://127.0.0.1:3012')).toBe(200)
    allowDevOrigins(true)
  })
})
