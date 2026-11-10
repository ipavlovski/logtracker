// The web app's server: the catalog API and the files under data/assets. Astro hands it every request its pages
// don't handle (web/pages/[...hono].ts). The MCP server (mcp/server.ts) uses the same lib/, without going through here.
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { logger } from 'hono/logger'
import { validator } from 'hono/validator'
import { isTagKind, normalizeTag, type TagKind } from '../../shared/tags.ts'
import type { UpdateYtVideoBody, YtImageSection } from '../../shared/types.ts'
import { ASSETS_DIR } from './db/client.ts'
import { startAutoImport } from './lib/autoImport.ts'
import { checkKey } from './lib/dataApi.ts'
import { addImage, addingPlaylists, addPlaylist, deleteImage, deleteVideo, getVideo, importAll, importPlaylist, library, listPlaylists, removePlaylist, reorderImages, updateVideo } from './lib/library.ts'
import { saveUpload } from './lib/media.ts'
import { YoutubeError } from './lib/playlist.ts'
import { publicSettings, saveSettings } from './lib/settings.ts'
import { branchTag, deleteTag, moveTag, tagInfos } from './lib/tags.ts'
import { thumbStatus } from './lib/thumbs.ts'
import { bad, defined, notFound, obj, optBool, optStr, optStrArr, str, type Obj } from './lib/validate.ts'

// Screen recordings are the big ones.
const MAX_UPLOAD = 500 * 1024 * 1024

function parseUpdate(v: unknown): UpdateYtVideoBody {
  const o = obj(v)
  const strOrNull = (k: string) => {
    const v = o[k]
    if (v !== undefined && v !== null && typeof v !== 'string') bad(`${k} must be a string or null`)
    return v as string | null | undefined
  }
  return defined({
    notes: optStr(o, 'notes'),
    comments: optStr(o, 'comments'),
    category: strOrNull('category'),
    tags: optStrArr(o, 'tags'),
    activeImageId: strOrNull('activeImageId'),
    commentsActiveImageId: strOrNull('commentsActiveImageId'),
  })
}

const SECTIONS: YtImageSection[] = ['notes', 'comments']
const section = (v: string | undefined): YtImageSection => (SECTIONS.includes(v as YtImageSection) ? (v as YtImageSection) : bad('section must be notes or comments'))

function tagField(o: Obj, k: string): string {
  const t = normalizeTag(str(o, k))
  if (!t) bad(`${k} is not a valid tag`)
  return t
}

/** Which set a tag operation works on: the categories ($) or the user's tags (#). */
function kindField(o: Obj): TagKind {
  return isTagKind(o.kind) ? o.kind : bad('kind must be category or tag')
}

const parseMove = (v: unknown) => {
  const o = obj(v)
  return { kind: kindField(o), from: tagField(o, 'from'), to: tagField(o, 'to') }
}

const api = new Hono()
  .get('/library', (c) => c.json(library()))
  .get('/tags', (c) => c.json({ categories: tagInfos('category'), tags: tagInfos('tag') }))
  .get('/videos/:id', (c) => c.json(getVideo(c.req.param('id')) ?? notFound('video')))
  .patch('/videos/:id', validator('json', parseUpdate), (c) => c.json(updateVideo(c.req.param('id'), c.req.valid('json'))))
  .delete('/videos/:id', (c) => {
    deleteVideo(c.req.param('id'))
    return c.json({ ok: true })
  })
  // Pasted/dropped images, gifs and videos for a video's notes or comments (screenshots, recordings), stored under assets/.
  .post(
    '/videos/:id/images/:section',
    validator('form', (v) => {
      const file = v.file
      if (!(file instanceof File)) bad('file is required')
      if (!/^(image|video)\//.test(file.type)) bad('only images and videos are supported')
      if (file.size > MAX_UPLOAD) bad('file too large')
      return { file }
    }),
    async (c) => {
      const videoId = c.req.param('id')
      const sec = section(c.req.param('section'))
      getVideo(videoId) ?? notFound('video')
      const { file } = c.req.valid('form')
      const id = randomUUID()
      return c.json(addImage(videoId, sec, { id, ...(await saveUpload(id, file)) }), 201)
    },
  )
  .post(
    '/videos/:id/images/:section/order',
    validator('json', (v) => ({ ids: optStrArr(obj(v), 'ids') ?? [] })),
    (c) => {
      reorderImages(c.req.param('id'), section(c.req.param('section')), c.req.valid('json').ids)
      return c.json({ ok: true })
    },
  )
  .delete('/images/:id', (c) => c.json(deleteImage(c.req.param('id'))))

  // ── categories and tags (`kind` says which) ──
  .post('/tags/rename', validator('json', parseMove), (c) => {
    const { kind, from, to } = c.req.valid('json')
    moveTag(kind, from, to)
    return c.json({ tag: to })
  })
  .post('/tags/merge', validator('json', parseMove), (c) => {
    const { kind, from, to } = c.req.valid('json')
    moveTag(kind, from, to)
    return c.json({ tag: to })
  })
  .post(
    '/tags/delete',
    validator('json', (v) => ({ kind: kindField(obj(v)), tag: tagField(obj(v), 'tag') })),
    (c) => {
      const { kind, tag } = c.req.valid('json')
      deleteTag(kind, tag)
      return c.json({ ok: true })
    },
  )
  .post(
    '/tags/branch',
    validator('json', (v) => ({ ...parseMove(v), videoIds: optStrArr(obj(v), 'videoIds') ?? [] })),
    (c) => {
      const { kind, from, to, videoIds } = c.req.valid('json')
      branchTag(kind, from, to, videoIds)
      return c.json({ tag: to })
    },
  )

  // ── playlists and the importer ──
  .get('/playlists', (c) => c.json({ playlists: listPlaylists(), adding: addingPlaylists(), settings: publicSettings(), thumbs: thumbStatus() }))
  .post(
    '/playlists',
    validator('json', (v) => ({ url: str(obj(v), 'url') })),
    async (c) => c.json(await addPlaylist(c.req.valid('json').url), 201),
  )
  .delete('/playlists/:id', (c) => {
    removePlaylist(c.req.param('id'))
    return c.json({ ok: true })
  })
  .post('/playlists/:id/import', async (c) => c.json(await importPlaylist(c.req.param('id'))))
  .post('/import', async (c) => c.json({ results: await importAll() }))
  .get('/settings', (c) => c.json(publicSettings()))
  .patch(
    '/settings',
    validator('json', (v) => {
      const o = obj(v)
      const key = o.apiKey
      if (key !== undefined && key !== null && typeof key !== 'string') bad('apiKey must be a string or null')
      return defined({ auto: optBool(o, 'auto'), apiKey: key === null ? null : (key as string | undefined)?.trim() }) as { auto?: boolean; apiKey?: string | null }
    }),
    async (c) => {
      const { auto, apiKey } = c.req.valid('json')
      // A new key is tried once first, so a typo shows up here rather than at the next import.
      if (apiKey)
        try {
          await checkKey(apiKey)
        } catch (err) {
          if (err instanceof YoutubeError) bad(err.message)
          throw err
        }
      saveSettings({ ...(auto !== undefined && { auto }), ...(apiKey !== undefined && { apiKey: apiKey ?? undefined }) })
      return c.json(publicSettings())
    },
  )

const CONTENT_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
}

const app = new Hono()
if (process.env.NODE_ENV !== 'test') app.use('/api/*', logger())
app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status)
  console.error(err)
  return c.json({ error: 'internal error' }, 500)
})

const routes = app.route('/api', api)
export type AppType = typeof routes

// data/assets/<file>. Names are server-made (video ids, uuids) and never change, so they are cached for good.
app.get('/assets/:file', async (c) => {
  const file = c.req.param('file')
  if (!/^[\w.-]+$/.test(file) || file.startsWith('.')) return c.text('not found', 404)
  const body = await readFile(path.join(ASSETS_DIR, file)).catch(() => null)
  if (!body) return c.text('not found', 404)
  return c.body(body, 200, {
    'content-type': CONTENT_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
    'cache-control': 'public, max-age=31536000, immutable',
  })
})

app.notFound((c) => c.json({ error: 'not found' }, 404))

if (process.env.NODE_ENV !== 'test') startAutoImport()

export default app
