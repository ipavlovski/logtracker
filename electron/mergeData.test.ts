import Database from 'better-sqlite3'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { mergeInto } from './mergeData.ts'

const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'logtracker-merge-'))

function makeDb(file: string, table: string, rows: number) {
  mkdirSync(path.dirname(file), { recursive: true })
  const db = new Database(file)
  db.pragma('journal_mode = WAL')
  db.exec(`CREATE TABLE ${table} (id INTEGER PRIMARY KEY)`)
  for (let i = 0; i < rows; i++) db.prepare(`INSERT INTO ${table} DEFAULT VALUES`).run()
  return db
}
const count = (file: string, table: string) => {
  const db = new Database(file, { readonly: true })
  try {
    return (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n
  } finally {
    db.close()
  }
}

function sources() {
  const tracker = tmp()
  makeDb(path.join(tracker, 'db', 'tracker.db'), 'tasks', 3).close()
  mkdirSync(path.join(tracker, 'gps'))
  writeFileSync(path.join(tracker, 'gps', '2026-10-01.zip'), 'gps')
  writeFileSync(path.join(tracker, 'google.json'), '{}')

  const logs = tmp()
  // Left open, as by a running Logcadence: the copy must still be complete (WAL contents included).
  const open = makeDb(path.join(logs, 'db', 'content.db'), 'entries', 5)
  makeDb(path.join(logs, 'db', 'events.db'), 'events', 2).close()
  mkdirSync(path.join(logs, 'journals'))
  writeFileSync(path.join(logs, 'journals', '2026_10_01.md'), '- note')
  mkdirSync(path.join(logs, 'assets'))
  writeFileSync(path.join(logs, 'assets', 'a.png'), 'png')
  // Leftovers of features that moved to Logtracker or the web apps.
  writeFileSync(path.join(logs, 'youtube.json'), '{}')
  mkdirSync(path.join(logs, 'gps'))
  return { tracker, logs, open }
}

describe('bringing the merged apps’ data together', () => {
  it('copies tracker and logs data into one folder, leaving the sources as they were', async () => {
    const { tracker, logs, open } = sources()
    const target = path.join(tmp(), 'Logtracker')
    const steps: string[] = []
    const r = await mergeInto(target, { tracker, logs }, (s) => steps.push(s.what))
    open.close()

    expect(r.copied).toEqual(['db/tracker.db', 'gps', 'google.json', 'db/content.db', 'db/events.db', 'journals', 'assets'])
    expect(steps).toEqual(r.copied)
    expect(count(path.join(target, 'db', 'tracker.db'), 'tasks')).toBe(3)
    expect(count(path.join(target, 'db', 'content.db'), 'entries')).toBe(5)
    expect(count(path.join(target, 'db', 'events.db'), 'events')).toBe(2)
    expect(readFileSync(path.join(target, 'journals', '2026_10_01.md'), 'utf8')).toBe('- note')
    expect(readFileSync(path.join(target, 'gps', '2026-10-01.zip'), 'utf8')).toBe('gps')
    expect(existsSync(path.join(target, 'youtube.json'))).toBe(false)
    // Sources untouched.
    expect(count(path.join(logs, 'db', 'content.db'), 'entries')).toBe(5)
    expect(existsSync(path.join(tracker, 'db', 'tracker.db'))).toBe(true)
  })

  it('works with only one of the apps installed, or neither', async () => {
    const { logs, open } = sources()
    open.close()
    const target = tmp()
    const r = await mergeInto(target, { logs })
    expect(r.copied).toEqual(['db/content.db', 'db/events.db', 'journals', 'assets'])
    expect(r.skipped).toContain('db/tracker.db')

    const empty = tmp()
    expect((await mergeInto(empty, {})).copied).toEqual([])
    expect(existsSync(path.join(empty, 'db'))).toBe(true)
  })

  it('never overwrites what the data folder already has (a second run changes nothing)', async () => {
    const { tracker, logs, open } = sources()
    open.close()
    const target = tmp()
    await mergeInto(target, { tracker, logs })
    makeDb(path.join(tracker, 'db', 'more.db'), 't', 0).close()
    const again = await mergeInto(target, { tracker, logs })
    expect(again.copied).toEqual([])
    expect(count(path.join(target, 'db', 'content.db'), 'entries')).toBe(5)
  })
})
