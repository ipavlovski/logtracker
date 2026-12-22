import type Database from 'better-sqlite3'

// Undo and redo for everything the app's window changes, in every tab at once.
//
// How: each table of tracker.db and content.db gets three TEMP triggers that, while a change made from the window is
// being handled, write the SQL that would reverse each row change into a TEMP log (after sqlite.org/undoredo.html).
// One request from the window is one step ("group"); steps are kept on a stack per tab (the request says which tab it
// came from). Undoing a step runs its log backwards, and what that changes is logged the same way, as the step's
// redo. Deletes that cascade (a project and its tasks) and "set null" links come back too, since their row changes
// are logged like any other.
//
// Everything here lives in the connection (TEMP tables and triggers, the stacks in memory): nothing is migrated, and
// the history is gone when the app restarts.
//
// Not undoable, on purpose: imports and background scans (they run outside a step, or inside noUndo), a day's notes
// (the editor has its own history), and activity recording.

export type UndoDbName = 'tracker' | 'content'

export interface UndoDb {
  name: UndoDbName
  sqlite: Database.Database
  /** Tables left out: written by background jobs only, or with a history of their own. */
  skip: string[]
  /** content.db: the journal day a row of a table belongs to (an SQL expression over new./old.), for the markdown mirror. */
  dateOf?: Record<string, (row: 'new' | 'old') => string>
}

/** Something a step does besides its row changes (text put back into a day's notes when a filing is undone). */
export interface Companion {
  undo(): void
  redo(): void
}

interface Step {
  id: number
  label: string
  companion?: Companion
  /** Steps saved one after another under one key are one step (an editor saving its text as it is typed). */
  join?: string
}

export interface UndoResult {
  label: string
  /** Journal days whose entries changed (content.db), for the caller to refresh their files. */
  dates: string[]
}

const MAX_STEPS = 100
const dbs: UndoDb[] = []
const stacks = new Map<string, { undo: Step[]; redo: Step[] }>()
let nextId = 0
/** The step being recorded. */
let open: { step: Step; scope: string } | null = null

const stackOf = (scope: string) => stacks.get(scope) ?? stacks.set(scope, { undo: [], redo: [] }).get(scope)!
const q = (name: string) => `"${name.replace(/"/g, '""')}"`

/** Sets the triggers up on a database just opened. Safe to call again (a table added by a migration gets its own). */
export function installUndo(db: UndoDb) {
  const { sqlite } = db
  sqlite.exec(`
    CREATE TEMP TABLE IF NOT EXISTS undo_ctl(active INTEGER NOT NULL, grp INTEGER NOT NULL);
    INSERT INTO undo_ctl SELECT 0, 0 WHERE NOT EXISTS (SELECT 1 FROM undo_ctl);
    CREATE TEMP TABLE IF NOT EXISTS undo_log(seq INTEGER PRIMARY KEY AUTOINCREMENT, grp INTEGER NOT NULL, sql TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS temp.undo_log_grp ON undo_log(grp);
    CREATE TEMP TABLE IF NOT EXISTS undo_dates(grp INTEGER NOT NULL, date TEXT);
  `)
  const tables = (sqlite.prepare(`SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_\\_%' ESCAPE '\\'`).all() as { name: string }[])
    .map((t) => t.name)
    .filter((t) => !db.skip.includes(t))
  for (const t of tables) {
    const cols = (sqlite.prepare(`SELECT name FROM pragma_table_xinfo(?) WHERE hidden = 0`).all(t) as { name: string }[]).map((c) => c.name)
    const when = 'WHEN (SELECT active FROM undo_ctl) = 1'
    const log = (sql: string) => `INSERT INTO undo_log(grp, sql) VALUES ((SELECT grp FROM undo_ctl), ${sql});`
    const day = (row: 'new' | 'old') => (db.dateOf?.[t] ? `INSERT INTO undo_dates(grp, date) VALUES ((SELECT grp FROM undo_ctl), ${db.dateOf[t]!(row)});` : '')
    const lit = (s: string) => `'${s.replace(/'/g, "''")}'`
    const set = cols.map((c) => `${lit(`${q(c)}=`)}||quote(old.${q(c)})`).join(`||','||`)
    const values = cols.map((c) => `quote(old.${q(c)})`).join(`||','||`)
    const tr = (suffix: string) => q(`undo_${t}_${suffix}`)
    sqlite.exec(`
      DROP TRIGGER IF EXISTS temp.${tr('i')};
      DROP TRIGGER IF EXISTS temp.${tr('u')};
      DROP TRIGGER IF EXISTS temp.${tr('d')};
      CREATE TEMP TRIGGER ${tr('i')} AFTER INSERT ON main.${q(t)} ${when} BEGIN
        ${log(`${lit(`DELETE FROM ${q(t)} WHERE rowid=`)}||new.rowid`)}
        ${day('new')}
      END;
      CREATE TEMP TRIGGER ${tr('u')} AFTER UPDATE ON main.${q(t)} ${when} BEGIN
        ${log(`${lit(`UPDATE ${q(t)} SET `)}||${set}||' WHERE rowid='||old.rowid`)}
        ${day('old')}
        ${day('new')}
      END;
      CREATE TEMP TRIGGER ${tr('d')} BEFORE DELETE ON main.${q(t)} ${when} BEGIN
        ${log(`${lit(`INSERT INTO ${q(t)}(rowid,${cols.map(q).join(',')}) VALUES(`)}||old.rowid||','||${values}||')'`)}
        ${day('old')}
      END;
    `)
  }
  if (!dbs.some((d) => d.name === db.name)) dbs.push(db)
}

function ctl(active: boolean, grp: number) {
  for (const { sqlite } of dbs) sqlite.prepare('UPDATE undo_ctl SET active = ?, grp = ?').run(active ? 1 : 0, grp)
}

const logged = (grp: number) => dbs.some(({ sqlite }) => sqlite.prepare('SELECT 1 FROM undo_log WHERE grp = ? LIMIT 1').get(grp))

function forget(step: Step) {
  for (const { sqlite } of dbs) {
    sqlite.prepare('DELETE FROM undo_log WHERE grp = ?').run(step.id)
    sqlite.prepare('DELETE FROM undo_dates WHERE grp = ?').run(step.id)
  }
}

/** Starts recording a step for `scope` (a tab). Row changes until endStep belong to it. */
export function beginStep(scope: string, label: string) {
  if (open || !dbs.length) return
  open = { step: { id: ++nextId, label }, scope }
  ctl(true, open.step.id)
}

/** Names the step being recorded, or gives it a companion. No-op outside a step. */
export function describeStep(d: { label?: string; companion?: Companion }) {
  if (!open) return
  if (d.label) open.step.label = d.label
  if (d.companion) open.step.companion = d.companion
}

/**
 * Ends the step. It goes on its tab's undo stack if it changed anything; returns its label then. With `join`, it
 * becomes part of the step before it when that one ended under the same key: undoing takes both back at once.
 */
export function endStep(join?: string): string | null {
  if (!open) return null
  const { step, scope } = open
  open = null
  ctl(false, 0)
  if (!logged(step.id)) return null
  const s = stackOf(scope)
  const last = s.undo.at(-1)
  if (join && last?.join === join) {
    for (const { sqlite } of dbs) {
      sqlite.prepare('UPDATE undo_log SET grp = ? WHERE grp = ?').run(last.id, step.id)
      sqlite.prepare('UPDATE undo_dates SET grp = ? WHERE grp = ?').run(last.id, step.id)
    }
    for (const r of s.redo.splice(0)) forget(r)
    return last.label
  }
  step.join = join
  s.undo.push(step)
  // A new change ends what could be redone.
  for (const r of s.redo.splice(0)) forget(r)
  while (s.undo.length > MAX_STEPS) forget(s.undo.shift()!)
  return step.label
}

/** Runs `fn` with recording off: for writes that are not the user's (a scan that happens to run during a step). */
export function noUndo<T>(fn: () => T): T {
  if (!open) return fn()
  ctl(false, 0)
  try {
    return fn()
  } finally {
    ctl(true, open.step.id)
  }
}

/** Runs a step's log backwards, recording what that changes as step `into`. */
function replay(step: Step, into: Step): string[] {
  const dates = new Set<string>()
  ctl(true, into.id)
  try {
    for (const { sqlite } of dbs) {
      const rows = sqlite.prepare('SELECT sql FROM undo_log WHERE grp = ? ORDER BY seq DESC').all(step.id) as { sql: string }[]
      if (!rows.length) continue
      sqlite.transaction(() => {
        // A parent row and its children come back in the opposite order: links are checked once all are in.
        sqlite.pragma('defer_foreign_keys = ON')
        for (const r of rows) sqlite.exec(r.sql)
      })()
      for (const g of [step.id, into.id]) for (const r of sqlite.prepare('SELECT DISTINCT date FROM undo_dates WHERE grp = ? AND date IS NOT NULL').all(g) as { date: string }[]) dates.add(r.date)
    }
  } finally {
    ctl(false, 0)
  }
  forget(step)
  return [...dates]
}

function move(scope: string, from: 'undo' | 'redo'): UndoResult | null {
  if (open) throw new Error('a change is still being saved; try again')
  const s = stackOf(scope)
  const step = s[from].pop()
  if (!step) return null
  const into: Step = { id: ++nextId, label: step.label, companion: step.companion }
  let dates: string[]
  try {
    dates = replay(step, into)
  } catch (err) {
    // What the step changed has changed again since (or is gone): it can't be reversed any more. Its half-made
    // counterpart is dropped with it.
    forget(step)
    forget(into)
    throw new Error(`“${step.label}” can no longer be ${from === 'undo' ? 'undone' : 'redone'} (${(err as Error).message})`, { cause: err })
  }
  if (from === 'undo') step.companion?.undo()
  else step.companion?.redo()
  s[from === 'undo' ? 'redo' : 'undo'].push(into)
  return { label: step.label, dates }
}

export const undo = (scope: string) => move(scope, 'undo')
export const redo = (scope: string) => move(scope, 'redo')

/** What Ctrl+Z and Ctrl+Shift+Z would do in a tab now. */
export function undoState(scope: string): { undo: string | null; redo: string | null } {
  const s = stackOf(scope)
  return { undo: s.undo.at(-1)?.label ?? null, redo: s.redo.at(-1)?.label ?? null }
}

/** For tests: forgets every step and database. */
export function resetUndo() {
  dbs.length = 0
  stacks.clear()
  open = null
}
