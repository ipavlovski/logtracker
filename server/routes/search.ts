import { Hono } from 'hono'
import type { SearchResult } from '../../shared/types.ts'
import { db } from '../db/client.ts'
import { db as logsDb } from '../db/logs/client.ts'

// Search across the tabs (the command palette): every word must be in one of a row's fields, any case. The newest
// few per kind; a tab's own search goes further.

const PER_KIND = 6

interface Source {
  kind: SearchResult['kind']
  table: string
  id: string
  title: string
  /** A second line: who, where, how much. */
  sub: string
  /** Epoch ms, or a YYYY-MM-DD day. */
  when: string
  fields: string[]
}

const SOURCES: Source[] = [
  { kind: 'task', table: 'tasks', id: 'id', title: 'text', sub: "case when done_at is null then 'open' else 'done' end", when: 'coalesce(done_at, created_at)', fields: ['text'] },
  { kind: 'note', table: 'progress_notes', id: 'id', title: 'text', sub: "'progress note'", when: 'date', fields: ['text'] },
  { kind: 'checklist', table: 'checklists', id: 'id', title: 'title', sub: "'checklist'", when: 'updated_at', fields: ['title'] },
  { kind: 'event', table: 'events', id: 'id', title: 'title', sub: 'location', when: 'start_at', fields: ['title', 'location', 'notes'] },
  { kind: 'transaction', table: 'transactions', id: 'id', title: 'payee', sub: "printf('%.2f', amount / 100.0) || case when category <> '' then ' · ' || category else '' end", when: 'date', fields: ['payee', 'notes', 'category'] },
  { kind: 'message', table: 'messages', id: 'id', title: "counterpart || case when subject <> '' then ': ' || subject else '' end", sub: 'snippet', when: 'at', fields: ['counterpart', 'subject', 'snippet'] },
  { kind: 'web', table: 'web_visits', id: 'id', title: "case when title <> '' then title else url end", sub: 'url', when: 'at', fields: ['title', 'url'] },
  { kind: 'youtube', table: 'yt_watches', id: 'id', title: 'title', sub: "coalesce(channel, '')", when: 'at', fields: ['title', 'channel'] },
  { kind: 'ai', table: 'ai_chats', id: 'id', title: 'title', sub: 'source', when: 'started_at', fields: ['title'] },
  { kind: 'trip', table: 'gps_trips', id: 'id', title: 'note', sub: "'on the map'", when: 'start_at', fields: ['note'] },
  { kind: 'place', table: 'gps_places', id: 'id', title: 'name', sub: "'place'", when: 'created_at', fields: ['name'] },
]

const like = (word: string) => `%${word.replace(/[\\%_]/g, (m) => `\\${m}`)}%`

/** `fields` joined, containing every word. */
const where = (fields: string[], words: string[]) => words.map(() => `(${fields.map((f) => `coalesce(${f}, '')`).join(" || ' ' || ")}) LIKE ? ESCAPE '\\'`).join(' AND ')

const toMs = (when: number | string | null) => (typeof when === 'string' ? new Date(`${when}T12:00:00`).getTime() : when)

export function searchAll(q: string): SearchResult[] {
  const words = q.trim().split(/\s+/).filter(Boolean).slice(0, 6)
  if (!words.length || words.join('').length < 2) return []
  const args = words.map(like)
  const out: SearchResult[] = []
  // Entries by title, then by what is written in them.
  const entries = logsDb.$client
    .prepare(`SELECT id, title, date, coalesce(category, '') AS sub FROM entries WHERE ${where(['title'], words)} ORDER BY date DESC LIMIT ${PER_KIND}`)
    .all(...args) as { id: string; title: string; date: string; sub: string }[]
  const inNodes = logsDb.$client
    .prepare(
      `SELECT e.id AS id, e.title AS title, e.date AS date, substr(n.content, 1, 160) AS sub FROM nodes n JOIN entries e ON e.id = n.entry_id
       WHERE ${where(['n.content'], words)} ORDER BY e.date DESC LIMIT ${PER_KIND}`,
    )
    .all(...args) as typeof entries
  const seen = new Set<string>()
  for (const e of [...entries, ...inNodes]) {
    if (seen.has(e.id)) continue
    seen.add(e.id)
    out.push({ kind: 'entry', id: e.id, title: e.title || '(untitled)', sub: e.sub.replace(/\s+/g, ' '), at: toMs(e.date), date: e.date })
  }
  for (const s of SOURCES) {
    const rows = db.$client
      .prepare(`SELECT CAST(${s.id} AS TEXT) AS id, ${s.title} AS title, ${s.sub} AS sub, ${s.when} AS at FROM ${s.table} WHERE ${where(s.fields, words)} ORDER BY ${s.when} DESC LIMIT ${PER_KIND}`)
      .all(...args) as { id: string; title: string | null; sub: string | null; at: number | string | null }[]
    for (const r of rows) out.push({ kind: s.kind, id: r.id, title: (r.title ?? '').replace(/\s+/g, ' ').slice(0, 160), sub: (r.sub ?? '').replace(/\s+/g, ' ').slice(0, 160), at: toMs(r.at), date: typeof r.at === 'string' ? r.at : null })
  }
  return out
}

export const searchRoutes = new Hono().get('/search', (c) => c.json({ results: searchAll(c.req.query('q') ?? '') }))
