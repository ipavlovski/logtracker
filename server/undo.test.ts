import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { beginStep, describeStep, endStep, installUndo, noUndo, redo, resetUndo, undo, undoState } from './lib/undo.ts'

function setup() {
  const sqlite = new Database(':memory:')
  sqlite.pragma('foreign_keys = ON')
  sqlite.exec(`
    CREATE TABLE projects (id TEXT PRIMARY KEY, title TEXT NOT NULL, note TEXT);
    CREATE TABLE tasks (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, text TEXT, n REAL, data BLOB);
    CREATE TABLE events (id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id) ON DELETE SET NULL);
    CREATE TABLE marks (item TEXT, date TEXT, count INTEGER, PRIMARY KEY (item, date));
    CREATE TABLE scans (id INTEGER PRIMARY KEY AUTOINCREMENT, what TEXT);
  `)
  installUndo({ name: 'tracker', sqlite, skip: ['scans'], dateOf: { marks: (r) => `${r}.date` } })
  const all = (t: string) => sqlite.prepare(`SELECT * FROM ${t} ORDER BY 1, 2`).all()
  const step = (scope: string, label: string, sql: string) => {
    beginStep(scope, label)
    sqlite.exec(sql)
    return endStep()
  }
  return { sqlite, all, step }
}

afterEach(resetUndo)

describe('undo', () => {
  it('undoes and redoes inserts, updates and deletes, a step at a time', () => {
    const { all, step } = setup()
    step('tasks', 'Add project', `INSERT INTO projects VALUES ('p', 'Work', NULL)`)
    step('tasks', 'Add task', `INSERT INTO tasks VALUES ('t', 'p', 'it''s "quoted"', 1.5, x'00ff')`)
    step('tasks', 'Edit task', `UPDATE tasks SET text = 'changed', n = NULL WHERE id = 't'`)
    const edited = all('tasks')
    expect(undoState('tasks')).toEqual({ undo: 'Edit task', redo: null })

    expect(undo('tasks')?.label).toBe('Edit task')
    expect(all('tasks')).toEqual([{ id: 't', project_id: 'p', text: `it's "quoted"`, n: 1.5, data: Buffer.from([0, 255]) }])
    expect(undo('tasks')?.label).toBe('Add task')
    expect(all('tasks')).toEqual([])
    expect(undoState('tasks')).toEqual({ undo: 'Add project', redo: 'Add task' })

    expect(redo('tasks')?.label).toBe('Add task')
    expect(redo('tasks')?.label).toBe('Edit task')
    expect(all('tasks')).toEqual(edited)
    expect(redo('tasks')).toBeNull()
    // …and back again: a redone step can be undone.
    expect(undo('tasks')?.label).toBe('Edit task')
    expect(all('tasks')[0]).toMatchObject({ text: `it's "quoted"` })
  })

  it('brings back what a delete took with it: cascaded rows and cleared links', () => {
    const { all, step } = setup()
    step('s', 'setup', `INSERT INTO projects VALUES ('p', 'Work', 'n'); INSERT INTO tasks VALUES ('a', 'p', 'one', 1, NULL), ('b', 'p', 'two', 2, NULL); INSERT INTO events VALUES ('e', 'p')`)
    step('s', 'Delete project', `DELETE FROM projects WHERE id = 'p'`)
    expect(all('tasks')).toEqual([])
    expect(all('events')).toEqual([{ id: 'e', project_id: null }])
    undo('s')
    expect(all('projects')).toHaveLength(1)
    expect(all('tasks')).toHaveLength(2)
    expect(all('events')).toEqual([{ id: 'e', project_id: 'p' }])
    redo('s')
    expect(all('projects')).toEqual([])
    expect(all('tasks')).toEqual([])
  })

  it('keeps a stack per tab, and a new change clears that tab’s redo', () => {
    const { all, step } = setup()
    step('a', 'A1', `INSERT INTO marks VALUES ('x', '2026-12-01', 1)`)
    step('b', 'B1', `INSERT INTO marks VALUES ('y', '2026-12-02', 1)`)
    expect(undo('a')?.dates).toEqual(['2026-12-01'])
    expect(all('marks')).toEqual([{ item: 'y', date: '2026-12-02', count: 1 }])
    step('a', 'A2', `INSERT INTO marks VALUES ('z', '2026-12-03', 1)`)
    expect(undoState('a')).toEqual({ undo: 'A2', redo: null })
    expect(undoState('b')).toEqual({ undo: 'B1', redo: null })
    expect(undo('none')).toBeNull()
  })

  it('records nothing for a step that changed nothing, skipped tables, or writes inside noUndo', () => {
    const { sqlite, all, step } = setup()
    expect(step('s', 'nothing', `SELECT 1`)).toBeNull()
    expect(step('s', 'scan', `INSERT INTO scans (what) VALUES ('chrome')`)).toBeNull()
    // Saves under one key are one step; another change in between ends the run.
    const typed = (title: string, join?: string) => {
      beginStep('j', 'Edit')
      sqlite.prepare('UPDATE projects SET title = ? WHERE id = ?').run(title, 'j1')
      return endStep(join)
    }
    sqlite.prepare("INSERT INTO projects(id, title) VALUES ('j1', 'a')").run()
    typed('ab', 'k')
    typed('abc', 'k')
    typed('abcd', 'k')
    typed('other', 'k2')
    const title = () => (sqlite.prepare("SELECT title FROM projects WHERE id = 'j1'").get() as { title: string }).title
    undo('j')
    expect(title()).toBe('abcd')
    undo('j')
    expect(title()).toBe('a')
    redo('j')
    expect(title()).toBe('abcd')
    expect(undo('j')).toMatchObject({ label: 'Edit' })
    expect(undoState('j').undo).toBeNull()
    sqlite.prepare("DELETE FROM projects WHERE id = 'j1'").run()

    beginStep('s', 'mixed')
    sqlite.exec(`INSERT INTO projects VALUES ('p', 'Work', NULL)`)
    noUndo(() => sqlite.exec(`INSERT INTO projects VALUES ('bg', 'Background', NULL)`))
    describeStep({ label: 'Add Work' })
    expect(endStep()).toBe('Add Work')
    undo('s')
    expect(all('projects')).toEqual([{ id: 'bg', title: 'Background', note: null }])
    // Outside a step nothing is recorded.
    sqlite.exec(`DELETE FROM projects`)
    expect(undoState('s').undo).toBeNull()
  })

  it('runs a step’s companion, and gives up a step that no longer applies', () => {
    const { sqlite, step } = setup()
    const ran: string[] = []
    beginStep('s', 'File')
    sqlite.exec(`INSERT INTO projects VALUES ('p', 'Work', NULL)`)
    describeStep({ companion: { undo: () => ran.push('undo'), redo: () => ran.push('redo') } })
    endStep()
    undo('s')
    redo('s')
    expect(ran).toEqual(['undo', 'redo'])

    step('s', 'Delete', `DELETE FROM projects WHERE id = 'p'`)
    sqlite.exec(`INSERT INTO projects VALUES ('p', 'Someone else made it again', NULL)`)
    expect(() => undo('s')).toThrow(/can no longer be undone/)
    expect(undoState('s').undo).toBe('File')
  })
})
