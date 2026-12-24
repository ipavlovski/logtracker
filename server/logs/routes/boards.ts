import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { and, asc, desc, eq, inArray, like, or, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { validator } from 'hono/validator'
import { normalizeTag } from '../../../shared/logs/tags.ts'
import type { BoardDTO, BoardItemDTO, BoardItemPatch, FiledImages, LogImageDTO } from '../../../shared/logs/types.ts'
import { ASSETS_DIR, db } from '../../db/logs/client.ts'
import { boardItems, boards, entries, entryTags, images, nodes, tags } from '../../db/logs/content-schema.ts'
import { bad, date, defined, notFound, obj, optBool, optNum, optStr, optStrArr, optStrOrNull, str, type Obj } from '../../lib/validate.ts'
import { extension, imageUrl, tagSubtree, toImage } from '../lib/content.ts'
import { createEntry } from '../lib/entries.ts'
import { logEvent } from '../lib/events.ts'
import { saveUpload } from '../lib/media.ts'
import { dropItems, tagged } from '../../lib/taxonomy.ts'
import { describeStep } from '../../lib/undo.ts'

// The Images tab: boards of reference images laid out by hand. A board's images are files under assets/, uploaded
// here or pulled in from the Logs' entries (the same file, not a copy). Everything here can be undone (the routes
// are ordinary changes to content.db); the files of removed images stay until the asset cleanup.

const MAX_UPLOAD = 500 * 1024 * 1024
const MAX_FETCH = 100 * 1024 * 1024
/** How wide a new image is drawn, in board units, when the client does not say. */
const DEFAULT_W = 480

type ItemRow = typeof boardItems.$inferSelect

const toItem = (r: ItemRow, filed: BoardItemDTO['filed'] = null): BoardItemDTO => ({
  id: r.id,
  url: imageUrl(r.file),
  mime: r.mime,
  width: r.width,
  height: r.height,
  thumbUrl: r.thumb ? imageUrl(r.thumb) : null,
  x: r.x,
  y: r.y,
  w: r.w,
  rotation: r.rotation,
  z: r.z,
  flipX: r.flipX,
  flipY: r.flipY,
  locked: r.locked,
  addedAt: r.createdAt,
  filed,
})

/** Rows as they are sent, each with the entry its image is in (none when that was deleted since). */
function toItems(rows: ItemRow[]): BoardItemDTO[] {
  const ids = [...new Set(rows.flatMap((r) => r.sourceImageId ?? []))]
  const found = ids.length
    ? db.select({ id: images.id, entryId: entries.id, date: entries.date }).from(images).innerJoin(nodes, eq(nodes.id, images.nodeId)).innerJoin(entries, eq(entries.id, nodes.entryId)).where(inArray(images.id, ids)).all()
    : []
  const by = new Map(found.map(({ id, ...filed }) => [id, filed]))
  return rows.map((r) => toItem(r, by.get(r.sourceImageId ?? '')))
}

function listBoards(): BoardDTO[] {
  return tagged(
    'board',
    db
      .select({ id: boards.id, title: boards.title, position: boards.position, count: sql<number>`(select count(*) from board_images where board_images.board_id = boards.id)` })
      .from(boards)
      .orderBy(asc(boards.position))
      .all(),
  )
}

/** Where the next images go when the caller does not say: right of what is on the board, level with its top. */
function freeSpot(boardId: string): { x: number; y: number } {
  const r = db.select({ right: sql<number | null>`max(${boardItems.x} + ${boardItems.w})`, top: sql<number | null>`min(${boardItems.y})` }).from(boardItems).where(eq(boardItems.boardId, boardId)).get()
  return r?.right == null ? { x: 0, y: 0 } : { x: r.right + 32, y: r.top ?? 0 }
}

const boardRow = (id: string) => db.select().from(boards).where(eq(boards.id, id)).get() ?? notFound('board')
const topZ = (boardId: string) => db.select({ z: sql<number | null>`max(${boardItems.z})` }).from(boardItems).where(eq(boardItems.boardId, boardId)).get()?.z ?? 0
const touch = (boardId: string) => db.update(boards).set({ updatedAt: Date.now() }).where(eq(boards.id, boardId)).run()

function formNum(v: unknown, k: string): number | undefined {
  if (v === undefined || v === '') return undefined
  const n = Number(v)
  if (!Number.isFinite(n)) bad(`${k} must be a number`)
  return n
}

function parseUpload(v: Record<string, string | File | (string | File)[]>) {
  const { file, thumb } = v
  if (!(file instanceof File)) bad('file is required')
  if (!/^(image|video)\//.test(file.type)) bad('only images and videos are supported')
  if (file.size > MAX_UPLOAD) bad('file too large')
  if (thumb !== undefined && !(thumb instanceof File && /^image\//.test(thumb.type))) bad('thumb must be an image')
  return { file, thumb: thumb as File | undefined, width: formNum(v.width, 'width'), height: formNum(v.height, 'height'), x: formNum(v.x, 'x') ?? 0, y: formNum(v.y, 'y') ?? 0, w: formNum(v.w, 'w') }
}

function patchOf(v: unknown): BoardItemPatch {
  const o = obj(v)
  const p = defined({ id: str(o, 'id'), x: optNum(o, 'x'), y: optNum(o, 'y'), w: optNum(o, 'w'), rotation: optNum(o, 'rotation'), z: optNum(o, 'z'), flipX: optBool(o, 'flipX'), flipY: optBool(o, 'flipY'), locked: optBool(o, 'locked') })
  if (p.w !== undefined && !(p.w > 0)) bad('w must be more than 0')
  return p
}

const idsOf = (o: Obj, k: string): string[] => optStrArr(o, k) ?? bad(`${k} is required`)

export const boardRoutes = new Hono()
  .get('/boards', (c) => c.json({ boards: listBoards() }))
  .post(
    '/boards',
    validator('json', (v) => ({ title: str(obj(v), 'title').trim() || bad('A board needs a name') })),
    (c) => {
      const last = db.select({ p: sql<number | null>`max(${boards.position})` }).from(boards).get()?.p
      const now = Date.now()
      const row = { id: randomUUID(), title: c.req.valid('json').title, position: (last ?? 0) + 1, createdAt: now, updatedAt: now }
      db.insert(boards).values(row).run()
      return c.json({ id: row.id, title: row.title, position: row.position, count: 0, tags: [], area: null } satisfies BoardDTO, 201)
    },
  )
  // Images of the Logs' entries, newest first, for the "Add from Logs" picker; `q` matches the entry's title or a tag.
  // An image at an address, fetched here: a page's images often cannot be read from the window (the site does not
  // allow it), so one dragged in from a browser comes through this. The window then adds it as it adds a file.
  .get('/boards/fetch', async (c) => {
    let url: URL
    try {
      url = new URL(c.req.query('url') ?? '')
    } catch {
      return bad('url is not an address')
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') bad('only http and https addresses')
    const res = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { accept: 'image/*,video/*;q=0.9,*/*;q=0.5', 'user-agent': 'Mozilla/5.0' } }).catch((err: Error) => bad(`could not be fetched (${err.message})`))
    if (!res.ok) bad(`the site answered ${res.status}`)
    const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
    if (!/^(image|video)\//.test(type)) bad('that address is not an image or a video')
    if (Number(res.headers.get('content-length') ?? 0) > MAX_FETCH) bad('too large')
    const data = Buffer.from(await res.arrayBuffer())
    if (data.length > MAX_FETCH) bad('too large')
    return c.body(data, 200, { 'content-type': type, 'cache-control': 'no-store' })
  })
  .get('/boards/log-images', (c) => {
    const q = (c.req.query('q') ?? '').trim()
    const tag = normalizeTag(q)
    const limit = Math.min(500, Number(c.req.query('limit')) || 200)
    const tagged = tag ? db.selectDistinct({ id: entryTags.entryId }).from(entryTags).innerJoin(tags, eq(tags.id, entryTags.tagId)).where(tagSubtree(tag)) : null
    const rows = db
      .select({ image: images, date: entries.date, entryTitle: entries.title })
      .from(images)
      .innerJoin(nodes, eq(nodes.id, images.nodeId))
      .innerJoin(entries, eq(entries.id, nodes.entryId))
      .where(q ? or(like(entries.title, `%${q}%`), like(nodes.content, `%${q}%`), tagged ? inArray(entries.id, tagged) : undefined) : undefined)
      .orderBy(desc(entries.date), desc(images.createdAt))
      .limit(limit)
      .all()
    return c.json({ images: rows.map((r): LogImageDTO => ({ ...toImage(r.image), date: r.date, entryTitle: r.entryTitle })) })
  })
  .get('/boards/:id', (c) => {
    const b = boardRow(c.req.param('id'))
    const items = db.select().from(boardItems).where(eq(boardItems.boardId, b.id)).orderBy(asc(boardItems.z), asc(boardItems.createdAt)).all()
    return c.json({ id: b.id, title: b.title, items: toItems(items) })
  })
  .patch(
    '/boards/:id',
    validator('json', (v): { title?: string; position?: number } => {
      const o = obj(v)
      const title = optStr(o, 'title')?.trim()
      if (title === '') bad('A board needs a name')
      return defined({ title, position: optNum(o, 'position') })
    }),
    (c) => {
      const b = boardRow(c.req.param('id'))
      db.update(boards).set({ ...c.req.valid('json'), updatedAt: Date.now() }).where(eq(boards.id, b.id)).run()
      return c.json({ ok: true })
    },
  )
  .delete('/boards/:id', (c) => {
    const b = boardRow(c.req.param('id'))
    db.delete(boards).where(eq(boards.id, b.id)).run()
    dropItems('board', [b.id])
    return c.json({ ok: true })
  })
  // A pasted or dropped image, gif or video: stored under assets/ as an entry's would be, put at (x, y).
  .post('/boards/:id/items', validator('form', parseUpload), async (c) => {
    const boardId = c.req.param('id')
    boardRow(boardId)
    const b = c.req.valid('form')
    const id = randomUUID()
    const { file, mime } = await saveUpload(id, b.file)
    const thumb = b.thumb && !(b.file.type === 'image/gif' && mime.startsWith('video/')) ? `${id}-thumb.${extension(b.thumb)}` : null
    if (b.thumb && thumb) writeFileSync(path.join(ASSETS_DIR, thumb), Buffer.from(await b.thumb.arrayBuffer()))
    boardRow(boardId) // a gif can take a while to become an mp4: the board may be gone
    const row: ItemRow = { id, boardId, file, mime, width: b.width ?? null, height: b.height ?? null, thumb, sourceImageId: null, x: b.x, y: b.y, w: b.w ?? Math.min(DEFAULT_W, b.width ?? DEFAULT_W), rotation: 0, z: topZ(boardId) + 1, flipX: false, flipY: false, locked: false, createdAt: Date.now() }
    db.insert(boardItems).values(row).run()
    touch(boardId)
    return c.json(toItem(row), 201)
  })
  // Images of entries, put on the board in a row from (x, y): the same files, nothing is copied.
  .post(
    '/boards/:id/items/from-logs',
    validator('json', (v) => {
      const o = obj(v)
      return defined({ imageIds: idsOf(o, 'imageIds'), x: optNum(o, 'x'), y: optNum(o, 'y') }) as { imageIds: string[]; x?: number; y?: number }
    }),
    (c) => {
      const boardId = c.req.param('id')
      boardRow(boardId)
      const b = c.req.valid('json')
      const found = b.imageIds.length ? db.select().from(images).where(inArray(images.id, b.imageIds)).all() : []
      const byId = new Map(found.map((i) => [i.id, i]))
      const made: ItemRow[] = []
      // Sent from an entry, without a place in mind: beside what is there.
      const at = b.x === undefined || b.y === undefined ? freeSpot(boardId) : { x: b.x, y: b.y }
      let x = at.x
      let z = topZ(boardId)
      db.transaction(() => {
        for (const imageId of b.imageIds) {
          const i = byId.get(imageId)
          if (!i) continue
          const w = Math.min(DEFAULT_W, i.width ?? DEFAULT_W)
          const row: ItemRow = { id: randomUUID(), boardId, file: i.file, mime: i.mime, width: i.width, height: i.height, thumb: i.thumb, sourceImageId: i.id, x, y: at.y, w, rotation: 0, z: ++z, flipX: false, flipY: false, locked: false, createdAt: Date.now() }
          db.insert(boardItems).values(row).run()
          made.push(row)
          x += w + 16
        }
        touch(boardId)
      })
      return c.json({ items: toItems(made) }, 201)
    },
  )
  // Moves, sizes, turns, flips, restacks or locks several images at once (one change, so one undo step).
  .patch(
    '/boards/:id/items',
    validator('json', (v) => {
      const list = obj(v).items
      if (!Array.isArray(list) || list.length > 5000) bad('items must be an array')
      return { items: list.map(patchOf) }
    }),
    (c) => {
      const boardId = c.req.param('id')
      boardRow(boardId)
      db.transaction(() => {
        for (const { id, ...cols } of c.req.valid('json').items) if (Object.keys(cols).length) db.update(boardItems).set(cols).where(and(eq(boardItems.id, id), eq(boardItems.boardId, boardId))).run()
        touch(boardId)
      })
      return c.json({ ok: true })
    },
  )
  // Files images as an entry in Logs: its one node holds them, in the order they were added. The same files, nothing
  // is copied; they stay on the board unless `remove` says otherwise. One undo step.
  .post(
    '/boards/:id/items/file',
    validator('json', (v) => {
      const o = obj(v)
      return { ids: idsOf(o, 'ids'), date: date(o, 'date'), title: optStr(o, 'title'), category: optStrOrNull(o, 'category'), project: optStrOrNull(o, 'project'), tags: optStrArr(o, 'tags'), content: optStr(o, 'content') ?? '', remove: optBool(o, 'remove') ?? false }
    }),
    (c) => {
      const boardId = c.req.param('id')
      boardRow(boardId)
      const { ids, content, remove, ...entry } = c.req.valid('json')
      const mine = and(eq(boardItems.boardId, boardId), inArray(boardItems.id, ids))
      const rows = ids.length ? db.select().from(boardItems).where(mine).orderBy(asc(boardItems.createdAt), asc(boardItems.z)).all() : []
      if (!rows.length) bad('None of these images is on the board')
      const now = Date.now()
      const made = db.transaction(() => {
        const { id: entryId, nodeIds } = createEntry({ ...entry, nodes: [{ content }] })
        const nodeId = nodeIds[0]!
        rows.forEach((r, n) => {
          const image = { id: randomUUID(), nodeId, file: r.file, mime: r.mime, width: r.width, height: r.height, thumb: r.thumb, position: n + 1, createdAt: now }
          db.insert(images).values(image).run()
          // The first is the one shown large.
          if (n === 0) db.update(nodes).set({ activeImageId: image.id }).where(eq(nodes.id, nodeId)).run()
          db.update(boardItems).set({ sourceImageId: image.id }).where(eq(boardItems.id, r.id)).run()
          logEvent('image', image.id, 'create', { nodeId, file: r.file, mime: r.mime, width: r.width, height: r.height, thumb: r.thumb })
        })
        if (remove) db.delete(boardItems).where(mine).run()
        touch(boardId)
        return { entryId, date: entry.date }
      })
      describeStep({ label: 'File images' })
      return c.json(made satisfies FiledImages, 201)
    },
  )
  // Takes images off the board.
  .post(
    '/boards/:id/items/remove',
    validator('json', (v) => ({ ids: idsOf(obj(v), 'ids') })),
    (c) => {
      const boardId = c.req.param('id')
      boardRow(boardId)
      const { ids } = c.req.valid('json')
      if (ids.length) db.delete(boardItems).where(and(eq(boardItems.boardId, boardId), inArray(boardItems.id, ids))).run()
      touch(boardId)
      return c.json({ ok: true })
    },
  )
