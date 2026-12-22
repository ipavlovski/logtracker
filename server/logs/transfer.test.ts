import { createHash } from 'node:crypto'
import { createWriteStream, mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { EntryDTO } from '../../shared/logs/types.ts'
import type { Manifest } from './lib/transfer/format.ts'

// The db client reads LOGTRACKER_DATA_DIR at import time, so the app is imported after setting it.
const tmp = mkdtempSync(path.join(os.tmpdir(), 'logcadence-transfer-'))
const dataDir = path.join(tmp, 'source')
process.env.LOGTRACKER_DATA_DIR = dataDir
const zipFile = path.join(tmp, 'export.zip')

type Client = typeof import('../db/logs/client.ts')
type Transfer = typeof import('./lib/transfer/export.ts') & typeof import('./lib/transfer/import.ts')
let app: typeof import('../app.ts').app
let client: Client
let transfer: Transfer
let tables: typeof import('./lib/transfer/format.ts')

beforeAll(async () => {
  app = (await import('../app.ts')).app
  client = await import('../db/logs/client.ts')
  tables = await import('./lib/transfer/format.ts')
  transfer = { ...(await import('./lib/transfer/export.ts')), ...(await import('./lib/transfer/import.ts')) }
})
// Databases closed first: Windows can't delete open database files.
afterAll(async () => {
  await (await import('../db/testing.ts')).removeDataDir(tmp)
})

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await app.request(url, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${await res.text()}`)
  return (await res.json()) as T
}

async function exportLibrary(file = zipFile) {
  const lib = { db: client.db, eventsDb: client.eventsDb, dataDir }
  return transfer.exportTo(createWriteStream(file), lib)
}

describe('data export / import', () => {
  it('round-trips every table and the assets into an empty library', async () => {
    const e = await req<EntryDTO>('POST', '/api/logs/entries', { date: '2026-09-20', title: 'SSD check', tags: ['dev', 'hardware:disk'] })
    await req('PATCH', `/api/logs/nodes/${e.nodes[0]!.id}`, { content: 'smart data **ok**' })
    await req('POST', '/api/logs/entries', { date: '2026-09-21', title: 'archived one', tags: ['misc'] }).then((x) => req('PATCH', `/api/logs/entries/${(x as EntryDTO).id}`, { archived: true }))

    const form = new FormData()
    form.append('file', new File([Buffer.from('fake png bytes')], 'a.png', { type: 'image/png' }))
    const up = await app.request(`/api/logs/nodes/${e.nodes[0]!.id}/images`, { method: 'POST', body: form })
    expect(up.status).toBe(201)

    await req('PUT', '/api/logs/day-notes/2026-09-20', { content: 'raw notes of the day' })

    const manifest = await exportLibrary()
    expect(manifest.tables.entries!.rows).toBe(2)
    expect(manifest.tables.day_notes!.rows).toBe(1)
    expect(manifest.assets.files).toBe(1)
    expect(manifest.gps).toBeUndefined()

    const target = path.join(tmp, 'target')
    const { warnings } = transfer.importFrom(zipFile, { dataDir: target })
    expect(warnings).toEqual([])

    const { openContentDb, openEventsDb } = await import('../db/logs/open.ts')
    const content = openContentDb(path.join(target, 'db'))
    const events = openEventsDb(path.join(target, 'db'))
    try {
      for (const [name, t] of Object.entries(tables.CONTENT_TABLES)) expect(content.select().from(t).all(), name).toEqual(client.db.select().from(t).all())
      for (const [name, t] of Object.entries(tables.EVENTS_TABLES)) expect(events.select().from(t).all(), name).toEqual(client.eventsDb.select().from(t).all())
    } finally {
      content.$client.close()
      events.$client.close()
    }
    for (const f of readdirSync(path.join(dataDir, 'assets'))) expect(readFileSync(path.join(target, 'assets', f))).toEqual(readFileSync(path.join(dataDir, 'assets', f)))
    expect(readdirSync(target)).not.toContain('.importing')
  })

  it('refuses a library that already has data', () => {
    expect(() => transfer.importFrom(zipFile, { dataDir })).toThrow(/empty library/)
  })

  it('refuses exports from a newer format and corrupt tables', async () => {
    const { ZipWriter, withZip } = await import('../lib/zip.ts')
    const rewrite = async (file: string, edit: (name: string, data: Buffer) => Buffer) => {
      const members = withZip(zipFile, (ms) => ms.map((m) => [m.name, m.read()] as const))
      const zip = new ZipWriter(createWriteStream(file))
      for (const [name, data] of members) await zip.add(name, edit(name, data))
      await zip.finish()
    }

    const newer = path.join(tmp, 'newer.zip')
    await rewrite(newer, (name, data) => (name === 'manifest.json' ? Buffer.from(JSON.stringify({ ...JSON.parse(data.toString()), formatVersion: 99 })) : data))
    expect(() => transfer.importFrom(newer, { dataDir: path.join(tmp, 'empty1') })).toThrow(/newer version/)

    const corrupt = path.join(tmp, 'corrupt.zip')
    await rewrite(corrupt, (name, data) => (name === 'tables/entries.ndjson' ? Buffer.from(data.toString().replace('SSD', 'HDD')) : data))
    const empty = path.join(tmp, 'empty2')
    expect(() => transfer.importFrom(corrupt, { dataDir: empty })).toThrow(/checksum/)
    // A failed import leaves nothing behind.
    expect(readdirSync(empty).filter((f) => f !== 'db')).toEqual([])
  })

  it('imports an export made before GPS, activity and checklists moved to logtracker, skipping them', async () => {
    const { ZipWriter, withZip } = await import('../lib/zip.ts')
    const members = withZip(zipFile, (ms) => ms.map((m) => [m.name, m.read()] as const))
    const old = path.join(tmp, 'old.zip')
    const zip = new ZipWriter(createWriteStream(old))
    const gpsDays = Buffer.from(JSON.stringify({ date: '2026-09-17', sourceStamp: '1:2', dayStart: 0, homebaseId: null, homebaseOverride: false, pointCount: 1, processedAt: 0 }) + '\n')
    const gpx = Buffer.from('<gpx/>')
    for (const [name, data] of members) {
      if (name !== 'manifest.json') {
        await zip.add(name, data)
        continue
      }
      const m = JSON.parse(data.toString()) as Manifest
      m.tables.gps_days = { rows: 1, sha256: createHash('sha256').update(gpsDays).digest('hex') }
      m.gps = { files: 1, bytes: gpx.length }
      await zip.add(name, Buffer.from(JSON.stringify(m)))
    }
    await zip.add('tables/gps_days.ndjson', gpsDays)
    await zip.add('gps/20260917.gpx', gpx)
    await zip.finish()

    const target = path.join(tmp, 'old-target')
    const { warnings } = transfer.importFrom(old, { dataDir: target })
    expect(warnings).toEqual(['skipped unknown table "gps_days"', 'skipped 1 GPS file(s): GPS moved to logtracker'])
    expect(readdirSync(target)).not.toContain('gps')
  })

  it('imports Reddit and Bookmarks captures from a format 1 export as entries with their pages, their tags of / paths under bookmark/', async () => {
    const { ZipWriter, withZip } = await import('../lib/zip.ts')
    const ndjson = (rows: object[]) => Buffer.from(rows.map((r) => JSON.stringify(r) + '\n').join(''))
    const row = { url: '', title: 'T', site: '', icon: null, screenshot: 's.jpg', screenshotWidth: null, screenshotHeight: null, thumb: null, capturedAt: 1, capturedDate: '2026-09-20', notes: '', activeImageId: null, comments: '', commentsActiveImageId: null, updatedAt: 1 }
    const v1 = {
      captures: ndjson([
        { ...row, id: 'post', kind: 'reddit', key: 'abc', author: 'alice', score: 5, commentCount: null, postedAt: 7 },
        { ...row, id: 'mark', kind: 'bookmark', key: 'https://example.com/', author: null, score: null, commentCount: null, postedAt: null },
      ]),
      capture_tags: ndjson([
        { id: 1, kind: 'reddit', path: 'homelab', createdAt: 1 },
        { id: 2, kind: 'bookmark', path: 'homelab', createdAt: 1 },
        { id: 3, kind: 'reddit', path: 'nas:disk', createdAt: 1 },
        // Its '/' form, there too: the ':' one merges into it.
        { id: 4, kind: 'bookmark', path: 'nas/disk', createdAt: 1 },
      ]),
      capture_item_tags: ndjson([
        { captureId: 'post', tagId: 1, position: 0 },
        { captureId: 'post', tagId: 3, position: 1 },
        { captureId: 'mark', tagId: 2, position: 0 },
        { captureId: 'mark', tagId: 4, position: 1 },
      ]),
    } as Record<string, Buffer>
    const members = withZip(zipFile, (ms) => ms.map((m) => [m.name, m.read()] as const))
    const old = path.join(tmp, 'v1.zip')
    const zip = new ZipWriter(createWriteStream(old))
    for (const [name, data] of members) {
      const table = name.match(/^tables\/(.+)\.ndjson$/)?.[1]
      if (table && v1[table]) continue
      if (name !== 'manifest.json') {
        await zip.add(name, data)
        continue
      }
      const m = JSON.parse(data.toString()) as Manifest
      m.formatVersion = 1
      for (const [t, buf] of Object.entries(v1)) m.tables[t] = { rows: buf.toString().split('\n').filter(Boolean).length, sha256: createHash('sha256').update(buf).digest('hex') }
      await zip.add(name, Buffer.from(JSON.stringify(m)))
    }
    for (const [t, buf] of Object.entries(v1)) await zip.add(`tables/${t}.ndjson`, buf)
    await zip.finish()

    const target = path.join(tmp, 'v1-target')
    transfer.importFrom(old, { dataDir: target })
    const Database = (await import('better-sqlite3')).default
    const sqlite = new Database(path.join(target, 'db', 'content.db'), { readonly: true })
    try {
      expect(sqlite.prepare(`SELECT id, link_key AS linkKey, fields, published_at AS publishedAt, date, title FROM entries WHERE link_key IS NOT NULL ORDER BY id`).all()).toEqual([
        { id: 'cap:mark', linkKey: 'page:https://example.com/', fields: '{}', publishedAt: null, date: '2026-09-20', title: 'T' },
        { id: 'cap:post', linkKey: 'reddit:abc', fields: JSON.stringify({ author: 'alice', score: 5 }), publishedAt: 7, date: '2026-09-20', title: 'T' },
      ])
      expect(sqlite.prepare(`SELECT entry_id AS id, path FROM entry_tags JOIN tags ON tags.id = tag_id WHERE entry_id LIKE 'cap:%' ORDER BY entry_id, position`).all()).toEqual([
        { id: 'cap:mark', path: 'bookmark/homelab' },
        { id: 'cap:mark', path: 'bookmark/nas/disk' },
        { id: 'cap:post', path: 'bookmark/homelab' },
        { id: 'cap:post', path: 'bookmark/nas/disk' },
      ])
      // The screenshot: each capture's first node (format 6).
      expect(sqlite.prepare(`SELECT n.entry_id AS entryId, i.file FROM images i JOIN nodes n ON n.id = i.node_id WHERE n.entry_id LIKE 'cap:%' ORDER BY n.entry_id`).all()).toEqual([
        { entryId: 'cap:mark', file: 's.jpg' },
        { entryId: 'cap:post', file: 's.jpg' },
      ])
      expect(sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    } finally {
      sqlite.close()
    }
  })

  it('upgrades format 3 rows as migration 0016 does: entries for every item, one tag set, categories', () => {
    const t = transfer.toV4({
      tags: [
        { id: 1, path: 'build/well', createdAt: 1 },
        { id: 2, path: 'ai/claude', createdAt: 1 },
        { id: 3, path: 'dev', createdAt: 1 },
      ],
      entries: [
        { id: 'j', date: '2026-10-01', title: 'J', position: 1, archived: false, createdAt: 1, updatedAt: 1 },
        { id: 'c', date: '2026-10-01', title: 'C', position: 2, archived: false, createdAt: 1, updatedAt: 1 },
      ],
      entry_tags: [
        { entryId: 'j', tagId: 1, position: 0 },
        { entryId: 'c', tagId: 2, position: 0 },
        { entryId: 'c', tagId: 3, position: 1 },
      ],
      chats: [{ id: 'claude:x', source: 'claude', entryId: 'c' }],
      yt_videos: [{ id: 'v', title: 'V', addedAt: 5, addedDate: '2026-10-02', importedAt: 0, updatedAt: 6 }],
      yt_tags: [{ id: 1, path: 'build/well', createdAt: 2 }],
      yt_video_tags: [{ videoId: 'v', tagId: 1, position: 0 }],
      captures: [],
      capture_tags: [],
      capture_item_tags: [],
      board_items: [{ id: 'b', date: '2026-10-03', mime: 'video/mp4', createdAt: 7 }],
    })
    expect(t.entries!.map((e) => [e.id, e.type, e.subtype, e.category, e.date])).toEqual([
      ['j', 'journal', null, 'build', '2026-10-01'],
      ['c', 'ai', 'claude-chat', 'dev', '2026-10-01'],
      ['yt:v', 'video', 'youtube', 'build', '2026-10-02'],
      ['media:b', 'media', 'video', null, '2026-10-03'],
    ])
    expect(t.tags!.map((r) => [r.id, r.path])).toEqual([
      [1, 'build/well'],
      [3, 'dev'],
      [4, 'youtube/build/well'],
    ])
    expect(t.entry_tags).toEqual([
      { entryId: 'j', tagId: 1, position: 0 },
      { entryId: 'c', tagId: 3, position: 1 },
      { entryId: 'yt:v', tagId: 4, position: 0 },
    ])
    expect(t.yt_videos![0]).toMatchObject({ id: 'v', entryId: 'yt:v' })
    expect(t.board_items![0]).toMatchObject({ id: 'b', entryId: 'media:b' })
    expect(t.categories!.map((c) => c.name)).toEqual(['design', 'build', 'fabrication', 'dev', 'notes'])
  })

  it('upgrades format 4 rows as migration 0017 does: videos and AI chats left out', () => {
    const t = transfer.toV5({
      tags: [
        { id: 1, path: 'build/well', createdAt: 1 },
        { id: 2, path: 'dev', createdAt: 1 },
        { id: 3, path: 'youtube/misc', createdAt: 1 },
      ],
      entries: [
        { id: 'j', type: 'journal' },
        { id: 'c', type: 'ai' },
        { id: 'yt:v', type: 'video' },
        { id: 'media:b', type: 'media' },
      ],
      nodes: [
        { id: 'jn', entryId: 'j' },
        { id: 'cn', entryId: 'c' },
      ],
      images: [
        { id: 'ji', nodeId: 'jn' },
        { id: 'ci', nodeId: 'cn' },
      ],
      entry_tags: [
        { entryId: 'j', tagId: 1, position: 0 },
        { entryId: 'c', tagId: 2, position: 0 },
        { entryId: 'yt:v', tagId: 1, position: 0 },
        { entryId: 'yt:v', tagId: 3, position: 1 },
      ],
      chats: [{ id: 'claude:x' }],
      yt_videos: [{ id: 'v' }],
      board_items: [{ id: 'b', entryId: 'media:b' }],
    })
    expect(t.entries!.map((e) => e.id)).toEqual(['j', 'media:b'])
    expect(t.nodes!.map((n) => n.id)).toEqual(['jn'])
    expect(t.images!.map((i) => i.id)).toEqual(['ji'])
    expect(t.tags!.map((r) => r.path)).toEqual(['build/well'])
    expect(t.entry_tags).toEqual([{ entryId: 'j', tagId: 1, position: 0 }])
    expect(t.board_items).toEqual([{ id: 'b', entryId: 'media:b' }])
    expect(Object.keys(t)).not.toContain('yt_videos')
    expect(Object.keys(t)).not.toContain('chats')
  })

  it('upgrades format 5 rows as migration 0018 does: captures and board days become entries with nodes, types go', () => {
    const t = transfer.toV6({
      categories: [{ name: 'build', position: 1, createdAt: 0 }],
      tags: [{ id: 1, path: 'build/well', createdAt: 1 }],
      entries: [
        { id: 'j', type: 'journal', subtype: null, date: '2026-10-03', position: 2, createdAt: 1 },
        { id: 'cap:c', type: 'bookmark', subtype: 'reddit', date: '2026-10-03', position: 9000, createdAt: 9000 },
        { id: 'media:b1', type: 'media', subtype: 'image', date: '2026-10-03', position: 8000, createdAt: 8000 },
        { id: 'media:b2', type: 'media', subtype: 'video', date: '2026-10-03', position: 8001, createdAt: 8001 },
      ],
      nodes: [{ id: 'jn', entryId: 'j', position: 1 }],
      images: [{ id: 'ji', nodeId: 'jn', file: 'j.png', mime: 'image/png', position: 1 }],
      entry_tags: [
        { entryId: 'j', tagId: 1, position: 0 },
        { entryId: 'cap:c', tagId: 1, position: 0 },
      ],
      captures: [
        {
          id: 'c',
          entryId: 'cap:c',
          handler: 'reddit',
          key: 'k1',
          url: 'https://www.reddit.com/r/x/comments/k1/',
          site: 'r/SelfHosted',
          icon: 'icon-1.png',
          screenshot: 's.webp',
          screenshotWidth: 700,
          screenshotHeight: 2000,
          thumb: 't.jpg',
          fields: { score: 3 },
          publishedAt: 5,
          capturedAt: 9000,
          notes: 'my notes',
          activeImageId: null,
          comments: '',
          commentsActiveImageId: null,
          updatedAt: 9100,
        },
      ],
      capture_images: [{ id: 'cm', captureId: 'c', section: 'comments', file: 'cm.jpg', mime: 'image/jpeg', position: 1, createdAt: 9200 }],
      board_items: [
        { id: 'b1', entryId: 'media:b1', date: '2026-10-03', row: 1, position: 2, file: 'b1.png', thumb: null, mime: 'image/png', width: 10, height: 20, createdAt: 8000 },
        { id: 'b2', entryId: 'media:b2', date: '2026-10-03', row: 1, position: 1, file: 'b2.mp4', thumb: 'b2.jpg', mime: 'video/mp4', width: 30, height: 40, createdAt: 8001 },
      ],
    })
    expect(Object.keys(t).sort()).toEqual(['categories', 'day_notes', 'entries', 'entry_tags', 'images', 'nodes', 'tags'])
    expect(t.entries!.map((e) => [e.id, e.position])).toEqual([
      ['j', 2],
      ['cap:c', 4],
      ['board:2026-10-03', 3],
    ])
    expect(t.entries!.every((e) => !('type' in e) && !('subtype' in e))).toBe(true)
    expect(t.entries![1]).toMatchObject({ url: 'https://www.reddit.com/r/x/comments/k1/', linkKey: 'reddit:k1', icon: 'icon-1.png', fields: { score: 3 }, publishedAt: 5 })
    expect(t.nodes!.map((n) => [n.id, n.entryId, n.content ?? '', n.activeImageId ?? null])).toEqual([
      ['jn', 'j', '', null],
      ['c', 'cap:c', 'my notes', 'shot-c'],
      ['c-comments', 'cap:c', '', 'cm'],
      ['board:2026-10-03:1', 'board:2026-10-03', '', 'b2'],
    ])
    expect(t.images!.map((i) => [i.id, i.nodeId, i.mime, i.width, i.thumb])).toEqual([
      ['ji', 'jn', 'image/png', null, null],
      ['shot-c', 'c', 'image/webp', 700, 't.jpg'],
      ['cm', 'c-comments', 'image/jpeg', null, null],
      ['b2', 'board:2026-10-03:1', 'video/mp4', 30, 'b2.jpg'],
      ['b1', 'board:2026-10-03:1', 'image/png', 10, null],
    ])
    expect(t.tags!.map((r) => r.path)).toEqual(['build/well', 'reddit/selfhosted'])
    expect(t.entry_tags!.filter((l) => l.entryId === 'cap:c').map((l) => [l.tagId, l.position])).toEqual([
      [1, 0],
      [2, 1],
    ])
  })
})
