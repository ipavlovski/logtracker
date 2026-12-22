import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { openContentDb } from './db/logs/open.ts'
import { openTrackerDb, ROOT } from './db/open.ts'

// Tracker migration 0007_projects_to_tags on a database from before it: projects with tasks (and their media),
// notes, a checklist with ticks, tagged rows of the other kinds and tagged activity slots.

const tmp = mkdtempSync(path.join(os.tmpdir(), 'logtracker-projects-'))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

function migrationsBefore(tag: string): string {
  const dir = path.join(tmp, 'before')
  cpSync(path.join(ROOT, 'server/db/migrations/tracker'), dir, { recursive: true })
  const file = path.join(dir, 'meta/_journal.json')
  const journal = JSON.parse(readFileSync(file, 'utf8')) as { entries: { tag: string }[] }
  journal.entries = journal.entries.slice(0, journal.entries.findIndex((e) => e.tag === tag))
  writeFileSync(file, JSON.stringify(journal))
  return dir
}

describe('migration 0007_projects_to_tags', () => {
  it('makes each project a tag, links what it tagged, and loses no row', () => {
    const dbDir = path.join(tmp, 'db')
    mkdirSync(dbDir)
    const old = new Database(path.join(dbDir, 'tracker.db'))
    old.pragma('foreign_keys = ON')
    migrate(drizzle(old), { migrationsFolder: migrationsBefore('0007_projects_to_tags') })
    const run = (sql: string, ...args: unknown[]) => old.prepare(sql).run(...args)
    run(`INSERT INTO projects (id, title, color, archived, position, created_at) VALUES ('p1', 'Chicken Coop', '#5fb878', 0, 1, 1), ('p2', 'Old / Thing', NULL, 1, 2, 1)`)
    run(`INSERT INTO tasks (id, project_id, text, position, created_at, updated_at) VALUES ('t1', 'p1', 'frame', 1, 1, 1), ('t2', 'p2', 'weed', 2, 2, 2)`)
    run(`INSERT INTO task_media (id, task_id, file, name, mime, size, created_at) VALUES ('m1', 't1', 'm1.png', 'a.png', 'image/png', 3, 1)`)
    run(`INSERT INTO progress_notes (id, project_id, date, text, created_at) VALUES ('n1', 'p1', '2026-10-01', 'poured', 1)`)
    run(`INSERT INTO checklists (id, title, position, start_date, project_id, created_at, updated_at) VALUES ('c1', 'Morning', 1, '2026-10-01', 'p1', 1, 1), ('c2', 'Plain', 2, '2026-10-01', NULL, 1, 1)`)
    run(`INSERT INTO checklist_items (id, checklist_id, label, position, added_date, created_at) VALUES ('i1', 'c1', 'stretch', 1, '2026-10-01', 1)`)
    run(`INSERT INTO checklist_marks (item_id, date, count, updated_at) VALUES ('i1', '2026-10-02', 1, 1)`)
    run(`INSERT INTO events (id, title, start_at, end_at, project_id, created_at, updated_at) VALUES ('e1', 'Vet', 10, 20, 'p1', 1, 1)`)
    run(`INSERT INTO web_visits (profile, chrome_visit_id, at, title, url, project_id) VALUES ('a/Default', 7, 5, 'Coops', 'https://x.test/', 'p1'), ('a/Default', 8, 6, 'Other', 'https://y.test/', NULL)`)
    run(`INSERT INTO activity_projects (slot_at, project_id) VALUES (1798000200000, 'p1')`)
    old.close()

    const tracker = openTrackerDb(dbDir)
    const sqlite = tracker.$client
    const count = (table: string) => (sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n
    // Nothing went with the tables that were rebuilt or dropped.
    expect(['tasks', 'task_media', 'progress_notes', 'checklists', 'checklist_items', 'checklist_marks', 'events', 'web_visits'].map(count)).toEqual([2, 1, 1, 2, 1, 1, 1, 2])
    expect(sqlite.prepare(`SELECT name FROM sqlite_master WHERE name IN ('projects', 'activity_projects')`).all()).toEqual([])
    expect(sqlite.pragma('foreign_keys', { simple: true })).toBe(1)
    expect(sqlite.pragma('foreign_key_check')).toEqual([])
    sqlite.close()

    const content = openContentDb(dbDir).$client
    expect(content.prepare(`SELECT path, color, archived, pinned FROM tags ORDER BY path`).all()).toEqual([
      { path: 'project/chicken-coop', color: '#5fb878', archived: 0, pinned: 1 },
      { path: 'project/old/thing', color: null, archived: 1, pinned: 1 },
    ])
    const links = content.prepare(`SELECT kind, item_id AS id, path FROM item_tags JOIN tags ON tags.id = tag_id ORDER BY kind, item_id`).all()
    expect(links).toEqual([
      { kind: 'activity', id: '1798000200000', path: 'project/chicken-coop' },
      { kind: 'checklist', id: 'c1', path: 'project/chicken-coop' },
      { kind: 'event', id: 'e1', path: 'project/chicken-coop' },
      { kind: 'note', id: 'n1', path: 'project/chicken-coop' },
      { kind: 'task', id: 't1', path: 'project/chicken-coop' },
      { kind: 'task', id: 't2', path: 'project/old/thing' },
      { kind: 'web', id: '1', path: 'project/chicken-coop' },
    ])
    content.close()
  })
})
