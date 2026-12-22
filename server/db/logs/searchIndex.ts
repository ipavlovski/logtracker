import type Database from 'better-sqlite3'

// The full-text index of the logs: entry titles, node text and day notes in one FTS5 table of trigrams, so a search
// finds a word, or any part of one of three characters or more, without reading every row. `search_map` gives each
// indexed row a number of its own (the FTS rowid): the tables' own rowids are not kept by a VACUUM. Triggers keep the
// index in step. They are set again on every open, and the index is rebuilt when it does not hold exactly the rows
// the tables do (a migration that rebuilt a table dropped its triggers; a database from before the index).

const SOURCES = [
  { kind: 'entry', table: 'entries', key: 'id', text: 'title' },
  { kind: 'node', table: 'nodes', key: 'id', text: 'content' },
  { kind: 'note', table: 'day_notes', key: 'date', text: 'content' },
] as const

/** Tables of the index (the FTS table's own storage included): not content, so undo does not record them. */
export const SEARCH_TABLES = ['search_map', 'search_fts', 'search_fts_data', 'search_fts_idx', 'search_fts_content', 'search_fts_docsize', 'search_fts_config']

const rowOf = (kind: string, ref: string) => `(SELECT id FROM search_map WHERE kind = '${kind}' AND ref = ${ref})`

export function ensureSearchIndex(sqlite: Database.Database) {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS search_map(id INTEGER PRIMARY KEY, kind TEXT NOT NULL, ref TEXT NOT NULL, UNIQUE(kind, ref));
    CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(body, tokenize = 'trigram');
  `)
  for (const s of SOURCES) {
    const t = (suffix: string) => `search_${s.table}_${suffix}`
    // No OR IGNORE / OR REPLACE here: inside a trigger the statement that fired it decides what a conflict does.
    const put = `
        INSERT INTO search_map(kind, ref) SELECT '${s.kind}', new.${s.key} WHERE NOT EXISTS (SELECT 1 FROM search_map WHERE kind = '${s.kind}' AND ref = new.${s.key});
        DELETE FROM search_fts WHERE rowid = ${rowOf(s.kind, `new.${s.key}`)};
        INSERT INTO search_fts(rowid, body) VALUES (${rowOf(s.kind, `new.${s.key}`)}, new.${s.text});`
    sqlite.exec(`
      DROP TRIGGER IF EXISTS ${t('i')};
      DROP TRIGGER IF EXISTS ${t('u')};
      DROP TRIGGER IF EXISTS ${t('d')};
      CREATE TRIGGER ${t('i')} AFTER INSERT ON ${s.table} BEGIN
        ${put}
      END;
      CREATE TRIGGER ${t('u')} AFTER UPDATE OF ${s.text} ON ${s.table} BEGIN
        ${put}
      END;
      CREATE TRIGGER ${t('d')} AFTER DELETE ON ${s.table} BEGIN
        DELETE FROM search_fts WHERE rowid = ${rowOf(s.kind, `old.${s.key}`)};
        DELETE FROM search_map WHERE kind = '${s.kind}' AND ref = old.${s.key};
      END;
    `)
  }
  const count = (sql: string) => (sqlite.prepare(sql).get() as { n: number }).n
  const rows = SOURCES.reduce((n, s) => n + count(`SELECT count(*) AS n FROM ${s.table}`), 0)
  const stale = SOURCES.some((s) => count(`SELECT count(*) AS n FROM ${s.table} WHERE ${s.key} NOT IN (SELECT ref FROM search_map WHERE kind = '${s.kind}')`) > 0)
  if (stale || count('SELECT count(*) AS n FROM search_map') !== rows || count('SELECT count(*) AS n FROM search_fts') !== rows) rebuildSearchIndex(sqlite)
}

export function rebuildSearchIndex(sqlite: Database.Database) {
  sqlite.transaction(() => {
    sqlite.exec('DELETE FROM search_fts; DELETE FROM search_map;')
    for (const s of SOURCES) {
      sqlite.exec(`INSERT INTO search_map(kind, ref) SELECT '${s.kind}', ${s.key} FROM ${s.table}`)
      sqlite.exec(`INSERT INTO search_fts(rowid, body) SELECT m.id, t.${s.text} FROM ${s.table} t JOIN search_map m ON m.kind = '${s.kind}' AND m.ref = t.${s.key}`)
    }
  })()
}

/** The FTS query finding every term (each a phrase: no operators), or null when a term is too short for trigrams. */
export function matchQuery(terms: string[]): string | null {
  if (!terms.length || terms.some((t) => [...t].length < 3)) return null
  return terms.map((t) => `"${t.replace(/"/g, '""')}"`).join(' ')
}
