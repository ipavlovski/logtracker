import { and, desc, eq, sql, type SQL } from 'drizzle-orm'
import { Hono } from 'hono'
import { validator } from 'hono/validator'
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core'
import type { NoteHit, SearchHit } from '../../../shared/logs/types.ts'
import { db, eventsDb } from '../../db/logs/client.ts'
import { dayNotes, entries, nodes } from '../../db/logs/content-schema.ts'
import { events } from '../../db/logs/events-schema.ts'
import { matchQuery } from '../../db/logs/searchIndex.ts'
import { tagsFor } from '../lib/content.ts'

const LIMIT = 200

/** Every whitespace-separated term must appear (case-insensitive for ASCII). */
function allTerms(column: AnySQLiteColumn, terms: string[]): SQL | undefined {
  return and(...terms.map((t) => sql`${column} like ${'%' + t.replace(/[\\%_]/g, (m) => '\\' + m) + '%'} escape '\\'`))
}

function snippet(text: string, term: string): string {
  const flat = text.replace(/\s+/g, ' ')
  const i = Math.max(0, flat.toLowerCase().indexOf(term.toLowerCase()))
  const start = Math.max(0, i - 50)
  return (start > 0 ? '…' : '') + flat.slice(start, start + 160) + (start + 160 < flat.length ? '…' : '')
}

export const searchRoutes = new Hono()
  .get(
    '/search',
    validator('query', (v) => ({ q: String(v.q ?? '') })),
    (c) => {
      const terms = c.req.valid('query').q.trim().split(/\s+/).filter(Boolean)
      if (!terms.length) return c.json({ hits: [] as SearchHit[], notes: [] as NoteHit[] })

      // The index finds every term of three characters or more; a shorter one is looked for row by row.
      const match = matchQuery(terms)
      const found = (kind: 'entry' | 'node' | 'note') => sql`(SELECT m.ref FROM search_fts f JOIN search_map m ON m.id = f.rowid WHERE search_fts MATCH ${match} AND m.kind = ${kind})`
      const entryRows = db
        .select({ id: entries.id, category: entries.category, date: entries.date, title: entries.title, archived: entries.archived })
        .from(entries)
        .where(match ? sql`${entries.id} IN ${found('entry')}` : allTerms(entries.title, terms))
        .orderBy(desc(entries.date))
        .limit(LIMIT)
        .all()
      const nodeRows = db
        .select({
          id: nodes.id,
          content: nodes.content,
          archived: nodes.archived,
          entryId: entries.id,
          category: entries.category,
          date: entries.date,
          title: entries.title,
          entryArchived: entries.archived,
        })
        .from(nodes)
        .innerJoin(entries, eq(entries.id, nodes.entryId))
        .where(match ? sql`${nodes.id} IN ${found('node')}` : allTerms(nodes.content, terms))
        .orderBy(desc(entries.date), nodes.position)
        .limit(LIMIT)
        .all()

      const tagMap = tagsFor([...new Set([...entryRows.map((r) => r.id), ...nodeRows.map((r) => r.entryId)])])
      const hits: SearchHit[] = [
        ...entryRows.map((r) => ({
          entryId: r.id,
          category: r.category,
          nodeId: null,
          date: r.date,
          title: r.title,
          tags: tagMap.get(r.id) ?? [],
          snippet: '',
          archived: r.archived,
        })),
        ...nodeRows.map((r) => ({
          entryId: r.entryId,
          category: r.category,
          nodeId: r.id,
          date: r.date,
          title: r.title,
          tags: tagMap.get(r.entryId) ?? [],
          snippet: snippet(r.content, terms[0]!),
          archived: r.archived || r.entryArchived,
        })),
      ]
      // Days whose raw notes match, newest first.
      const notes: NoteHit[] = db
        .select()
        .from(dayNotes)
        .where(match ? sql`${dayNotes.date} IN ${found('note')}` : allTerms(dayNotes.content, terms))
        .orderBy(desc(dayNotes.date))
        .limit(LIMIT)
        .all()
        .map((r) => ({ date: r.date, snippet: snippet(r.content, terms[0]!) }))
      return c.json({ hits, notes })
    },
  )
  // Recent mutation log, newest first (debugging / future sync).
  .get('/events', (c) => {
    const limit = Math.min(500, Number(c.req.query('limit')) || 100)
    return c.json({ events: eventsDb.select().from(events).orderBy(desc(events.id)).limit(limit).all() })
  })
