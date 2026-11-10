import Database from 'better-sqlite3'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { importLogcadence } from './import-logcadence.ts'

// A Logcadence library folder: db/content.db with the YouTube tables (as before or after its 0016_unified_entries),
// assets/ with the files, youtube.json with the importer's settings.

const VIDEO_COLS = `id text primary key, title text not null, channel text not null default '', channel_url text, channel_avatar text,
  duration text, views text, published text, added_at integer not null, added_date text not null, notes text not null default '',
  active_image_id text, updated_at integer not null, published_at integer, imported_at integer not null default 0,
  comments text not null default '', comments_active_image_id text, channel_id text, thumb text, thumb_small text, thumb_size text`

function library(kind: 'before-0016' | 'after-0016') {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'lc-lib-'))
  mkdirSync(path.join(dir, 'db'))
  mkdirSync(path.join(dir, 'assets'))
  const db = new Database(path.join(dir, 'db', 'content.db'))
  db.exec(`CREATE TABLE yt_playlists (id text primary key, title text not null, channel text, created_at integer not null, last_import_at integer, last_error text, last_import_count integer)`)
  db.exec(`CREATE TABLE yt_images (id text primary key, video_id text not null, file text not null, mime text not null, position real not null, created_at integer not null, section text not null default 'notes')`)
  db.prepare('INSERT INTO yt_playlists VALUES (?, ?, ?, 1, 2, NULL, 2)').run('PL1', 'Builds', 'me')
  const video = (id: string, updated: number, extra = '') => [id, `Video ${id}`, 'WellCo', 100, '2026-10-01', `notes ${id}${extra}`, updated, `${id}.jpg`, `${id}-s.jpg`]
  if (kind === 'before-0016') {
    db.exec(`CREATE TABLE yt_videos (${VIDEO_COLS})`)
    db.exec('CREATE TABLE yt_tags (id integer primary key, path text not null unique, created_at integer not null)')
    db.exec('CREATE TABLE yt_video_tags (video_id text not null, tag_id integer not null, position integer not null)')
    db.exec("INSERT INTO yt_tags VALUES (1, 'build/well', 0), (2, 'pumps', 0)")
    db.exec("INSERT INTO yt_video_tags VALUES ('v1', 2, 1), ('v1', 1, 0)")
  } else {
    db.exec(`CREATE TABLE yt_videos (${VIDEO_COLS}, entry_id text)`)
    db.exec('CREATE TABLE tags (id integer primary key, path text not null unique, created_at integer not null)')
    db.exec('CREATE TABLE entry_tags (entry_id text not null, tag_id integer not null, position integer not null)')
    db.exec("INSERT INTO tags VALUES (1, 'youtube/build/well', 0), (2, 'pumps', 0), (3, 'build/well', 0)")
    // v1: one tag under youtube/, one moved into the main hierarchy since; a journal entry's own tag is not the video's
    db.exec("INSERT INTO entry_tags VALUES ('yt:v1', 1, 0), ('yt:v1', 2, 1), ('journal-1', 3, 0)")
  }
  const add = db.prepare(`INSERT INTO yt_videos (id, title, channel, added_at, added_date, notes, updated_at, thumb, thumb_small, thumb_size${kind === 'after-0016' ? ', entry_id' : ''})
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'hq'${kind === 'after-0016' ? ", ?" : ''})`)
  const row = (id: string) => (kind === 'after-0016' ? [...video(id, 5), `yt:${id}`] : video(id, 5))
  add.run(...row('v1'))
  add.run(...row('v2'))
  db.exec("INSERT INTO yt_images VALUES ('img1', 'v1', 'img1.png', 'image/png', 1, 0, 'comments')")
  db.close()
  for (const f of ['v1.jpg', 'v1-s.jpg', 'img1.png']) writeFileSync(path.join(dir, 'assets', f), f) // v2's thumbnails are missing
  writeFileSync(path.join(dir, 'youtube.json'), JSON.stringify({ auto: false, apiKey: 'k-123' }))
  return dir
}

describe('import from Logcadence', () => {
  it('copies videos, tags (minus youtube/; the first is the category), images, files and settings; refetches missing thumbnails', async () => {
    const dir = library('after-0016')
    expect(await importLogcadence(dir)).toEqual({ playlists: 1, created: 2, updated: 0, unchanged: 0, images: 1, files: 3, missingFiles: 2, settings: true })

    const { getVideo, listPlaylists } = await import('../web/server/lib/library.ts')
    const { ASSETS_DIR, DATA_DIR } = await import('../web/server/db/client.ts')
    expect(listPlaylists().map((p) => [p.id, p.title])).toEqual([['PL1', 'Builds']])
    expect(getVideo('v1')).toMatchObject({ category: 'build/well', tags: ['pumps'], notes: 'notes v1', thumbSize: 'hq', thumbUrl: '/assets/v1.jpg', commentImages: [{ id: 'img1', url: '/assets/img1.png' }] })
    expect(getVideo('v2')).toMatchObject({ category: null, tags: [], thumbSize: null, thumbUrl: null })
    expect(existsSync(path.join(ASSETS_DIR, 'img1.png'))).toBe(true)
    expect(JSON.parse(readFileSync(path.join(DATA_DIR, 'settings.json'), 'utf8'))).toEqual({ auto: false, apiKey: 'k-123' })

    // Again, from a library in the older layout, where v1 has changed since.
    const older = library('before-0016')
    const db = new Database(path.join(older, 'db', 'content.db'))
    db.exec("UPDATE yt_videos SET notes = 'changed', updated_at = 9 WHERE id = 'v1'")
    db.close()
    expect(await importLogcadence(older)).toMatchObject({ created: 0, updated: 1, unchanged: 1, settings: false })
    expect(getVideo('v1')).toMatchObject({ notes: 'changed', category: 'build/well', tags: ['pumps'] })
  })
})
