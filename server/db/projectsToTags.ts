import type Database from 'better-sqlite3'
import { normalizeTag } from '../../shared/logs/tags.ts'

// Projects became tags (tracker migration 0007_projects_to_tags drops them). Before it runs, this copies what the
// projects said into content.db: each project is a pinned tag `project/<title>` with its colour, and everything
// that pointed at a project is linked to that tag (item_tags). Safe to run twice: links are inserted once.

/** project_id columns, and the kind their rows are in item_tags (shared/taxonomy.ts). */
const LINKS: [table: string, kind: string][] = [
  ['tasks', 'task'],
  ['progress_notes', 'note'],
  ['checklists', 'checklist'],
  ['events', 'event'],
  ['transactions', 'transaction'],
  ['messages', 'message'],
  ['web_visits', 'web'],
  ['yt_watches', 'youtube'],
  ['ai_chats', 'ai'],
  ['gps_trips', 'trip'],
]

const hasTable = (db: Database.Database, name: string) => !!db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name)
const hasColumn = (db: Database.Database, table: string, column: string) => (db.prepare(`SELECT name FROM pragma_table_info(?)`).all(table) as { name: string }[]).some((c) => c.name === column)

/** Whether the tracker database still has its projects (it is from before 0007). */
export const hasProjects = (tracker: Database.Database) => hasTable(tracker, 'projects')

/** Copies projects and what they tagged into `content` (already migrated to 0022_shared_tags). Returns the links made. */
export function moveProjectsToTags(tracker: Database.Database, content: Database.Database): { tags: number; links: number } {
  if (!hasProjects(tracker)) return { tags: 0, links: 0 }
  const projects = tracker.prepare(`SELECT id, title, color, archived FROM projects ORDER BY position`).all() as { id: string; title: string; color: string | null; archived: number }[]
  let links = 0
  const insertTag = content.prepare(`INSERT INTO tags (path, color, archived, pinned, created_at) VALUES (?, ?, ?, 1, ?) ON CONFLICT (path) DO UPDATE SET pinned = 1, color = coalesce(tags.color, excluded.color)`)
  const tagId = content.prepare(`SELECT id FROM tags WHERE path = ?`).pluck()
  const link = content.prepare(`INSERT OR IGNORE INTO item_tags (kind, item_id, tag_id, position) VALUES (?, ?, ?, 0)`)
  content.transaction(() => {
    const now = Date.now()
    const tagOf = new Map<string, number>()
    for (const p of projects) {
      const path = normalizeTag(`project/${p.title}`).replace(/^project$/, 'project/untitled')
      insertTag.run(path, /^#[0-9a-f]{6}$/i.test(p.color ?? '') ? p.color : null, p.archived ? 1 : 0, now)
      tagOf.set(p.id, tagId.get(path) as number)
    }
    for (const [table, kind] of LINKS) {
      if (!hasTable(tracker, table) || !hasColumn(tracker, table, 'project_id')) continue
      const rows = tracker.prepare(`SELECT id, project_id AS p FROM ${table} WHERE project_id IS NOT NULL`).all() as { id: string | number; p: string }[]
      for (const r of rows) if (tagOf.has(r.p)) links += link.run(kind, String(r.id), tagOf.get(r.p)).changes
    }
    if (hasTable(tracker, 'activity_projects')) {
      const rows = tracker.prepare(`SELECT slot_at AS at, project_id AS p FROM activity_projects`).all() as { at: number; p: string }[]
      for (const r of rows) if (tagOf.has(r.p)) links += link.run('activity', String(r.at), tagOf.get(r.p)).changes
    }
  })()
  return { tags: projects.length, links }
}
