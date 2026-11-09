import Database from 'better-sqlite3'
import { mkdtempSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { importLogcadence } from './import-logcadence.ts'

// A Logcadence content.db with its chats table (other tables don't matter here).
function logcadenceDb(rows: { source: string; id: string; updated: number; title?: string }[]) {
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), 'lc-')), 'content.db')
  const db = new Database(file)
  db.exec(`CREATE TABLE chats (id text primary key, source text not null, external_id text not null, entry_id text, title text not null,
    started_at integer not null, updated_at integer not null, turns integer not null, messages text not null, meta text not null,
    node_ids text not null, source_stamp text, imported_at integer not null)`)
  const add = db.prepare('INSERT INTO chats VALUES (?, ?, ?, NULL, ?, ?, ?, 1, ?, ?, ?, ?, 0)')
  for (const r of rows)
    add.run(`${r.source}:${r.id}`, r.source, r.id, r.title ?? r.id, 1000, r.updated, JSON.stringify([{ role: 'user', text: `hi ${r.id}`, ts: 1000 }]), JSON.stringify({ model: 'm' }), '[]', `stamp-${r.id}`)
  db.close()
  return file
}

describe('import from Logcadence', () => {
  it('copies every chat under the new source names, and only newer copies on a second run', async () => {
    const file = logcadenceDb([
      { source: 'claude', id: 'c1', updated: 5 },
      { source: 'claude-code', id: 's1', updated: 5 },
      { source: 'gemini', id: 'g1', updated: 5 },
      { source: 'antigravity', id: 'a1', updated: 5 },
      { source: 'gpt', id: 'x', updated: 5 },
    ])
    expect(await importLogcadence(file)).toEqual({ created: 4, updated: 0, unchanged: 0, skipped: ['gpt:x (unknown source)'] })

    const { getChat, listChats } = await import('../web/server/lib/ai/importer.ts')
    expect(listChats().map((c) => c.id).sort()).toEqual(['claude-chat:c1', 'claude-code:s1', 'gemini-chat:g1', 'gemini-code:a1'])
    expect(getChat('gemini-code:a1')).toMatchObject({ source: 'gemini-code', messages: [{ role: 'user', text: 'hi a1', ts: 1000 }], meta: { model: 'm' } })

    const again = logcadenceDb([
      { source: 'claude', id: 'c1', updated: 9, title: 'Renamed' },
      { source: 'claude-code', id: 's1', updated: 5 },
    ])
    expect(await importLogcadence(again)).toMatchObject({ created: 0, updated: 1, unchanged: 1 })
    expect(getChat('claude-chat:c1')!.title).toBe('Renamed')
  })
})
