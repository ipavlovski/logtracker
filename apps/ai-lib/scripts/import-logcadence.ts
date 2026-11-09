/**
 * Copies the AI chats out of a Logcadence library, where they lived before ai-lib:
 *
 *   pnpm import:logcadence [path/to/Logcadence/db/content.db]
 *
 * Defaults to the Windows library (C:\Users\<you>\Documents\Logcadence). The database is copied first (with its
 * -wal file), so Logcadence can stay open. A chat already in ai-lib is only replaced by a newer copy, so running it
 * again is harmless. Logcadence's source names become ai-lib's: claude → claude-chat, gemini → gemini-chat,
 * antigravity → gemini-code.
 */
import Database from 'better-sqlite3'
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ChatSource } from '../shared/types.ts'

const SOURCE: Record<string, ChatSource> = { claude: 'claude-chat', 'claude-code': 'claude-code', gemini: 'gemini-chat', antigravity: 'gemini-code' }

interface LcChat {
  source: string
  external_id: string
  title: string
  started_at: number
  updated_at: number
  turns: number
  messages: string
  meta: string
  source_stamp: string | null
}

export interface LcImport {
  created: number
  updated: number
  unchanged: number
  skipped: string[]
}

/** Opens a copy of `file` (and its -wal), so a running Logcadence is left alone. */
function openCopy(file: string): { db: Database.Database; done(): void } {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'lc-import-'))
  const copy = path.join(dir, 'content.db')
  copyFileSync(file, copy)
  if (existsSync(file + '-wal')) copyFileSync(file + '-wal', copy + '-wal')
  const db = new Database(copy)
  return {
    db,
    done() {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

export async function importLogcadence(file: string): Promise<LcImport> {
  const { db: target } = await import('../web/server/db/client.ts')
  const { chats } = await import('../web/server/db/schema.ts')
  const { eq } = await import('drizzle-orm')
  const src = openCopy(file)
  const out: LcImport = { created: 0, updated: 0, unchanged: 0, skipped: [] }
  try {
    const rows = src.db.prepare('SELECT source, external_id, title, started_at, updated_at, turns, messages, meta, source_stamp FROM chats ORDER BY started_at').all() as LcChat[]
    target.transaction((tx) => {
      for (const r of rows) {
        const source = SOURCE[r.source]
        if (!source) {
          out.skipped.push(`${r.source}:${r.external_id} (unknown source)`)
          continue
        }
        const id = `${source}:${r.external_id}`
        const row = {
          title: r.title,
          startedAt: r.started_at,
          updatedAt: r.updated_at,
          turns: r.turns,
          messages: JSON.parse(r.messages),
          meta: JSON.parse(r.meta),
          sourceStamp: r.source_stamp,
          importedAt: Date.now(),
        }
        const existing = tx.select({ updatedAt: chats.updatedAt }).from(chats).where(eq(chats.id, id)).get()
        if (!existing) {
          tx.insert(chats).values({ id, source, externalId: r.external_id, ...row }).run()
          out.created++
        } else if (r.updated_at > existing.updatedAt) {
          tx.update(chats).set(row).where(eq(chats.id, id)).run()
          out.updated++
        } else out.unchanged++
      }
    })
  } finally {
    src.done()
  }
  return out
}

/** C:\Users\<user>\Documents\Logcadence\db\content.db, for the one Windows user that has it. */
function defaultLibrary(): string | null {
  const users = '/mnt/c/Users'
  if (!existsSync(users)) return null
  for (const u of readdirSync(users)) {
    const f = path.join(users, u, 'Documents', 'Logcadence', 'db', 'content.db')
    if (existsSync(f)) return f
  }
  return null
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = process.argv[2] ?? defaultLibrary()
  if (!file || !existsSync(file)) {
    console.error('usage: pnpm import:logcadence <path/to/Logcadence/db/content.db>')
    process.exit(1)
  }
  console.log(`Importing chats from ${file}`)
  const r = await importLogcadence(file)
  console.log(`✓ ${r.created} new, ${r.updated} updated, ${r.unchanged} already here`)
  for (const s of r.skipped) console.warn(`  skipped ${s}`)
}
