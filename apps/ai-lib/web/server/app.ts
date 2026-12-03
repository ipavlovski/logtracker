// The web app's server: the chats API. Astro hands it every request its pages don't handle (web/pages/[...hono].ts).
// The MCP server (mcp/server.ts) reads the same database through lib/, without going through here.
import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { logger } from 'hono/logger'
import { validator } from 'hono/validator'
import { isIsoDate } from '../../shared/dates.ts'
import { isChatSource } from '../../shared/types.ts'
import { startAutoScan } from './lib/ai/autoScan.ts'
import { claudeWebConnected } from './lib/ai/claudeWeb.ts'
import { deleteChat, getChat, importUpload, listChats, promptDays, scanLocal, sourceCounts } from './lib/ai/importer.ts'
import { describeSources } from './lib/ai/sources.ts'
import { readImage } from './lib/images.ts'
import { publicSettings, saveSettings } from './lib/settings.ts'
import { bad, defined, notFound, obj, optBool } from './lib/validate.ts'

const MAX_UPLOAD = 2 * 1024 * 1024 * 1024

const api = new Hono()
  .get('/sources', async (c) => {
    const connected = await claudeWebConnected()
    return c.json({ sources: describeSources().map((s) => (s.source === 'claude-chat' && connected !== undefined ? { ...s, connected } : s)), counts: sourceCounts() })
  })
  .get('/chats', (c) => {
    const { source, from, to, q, text } = c.req.query()
    if (source && !isChatSource(source)) bad('unknown source')
    if ((from && !isIsoDate(from)) || (to && !isIsoDate(to))) bad('from and to must be YYYY-MM-DD')
    return c.json({ chats: listChats({ source: source as never, from, to, q, text: text === '1' }) })
  })
  // Prompts per day from `from` on (for heatmaps).
  .get('/prompt-days', (c) => {
    const from = c.req.query('from') ?? ''
    if (!isIsoDate(from)) bad('from must be YYYY-MM-DD')
    return c.json({ days: promptDays(from) })
  })
  .get('/chats/:id', (c) => c.json(getChat(c.req.param('id')) ?? notFound('chat')))
  // An image pasted into a prompt. Named by a hash of its bytes, so it never changes.
  .get('/images/:name', (c) => {
    const img = readImage(c.req.param('name')) ?? notFound('image')
    return c.body(new Uint8Array(img.bytes), 200, { 'Content-Type': img.type, 'Cache-Control': 'private, max-age=31536000, immutable' })
  })
  .delete('/chats/:id', (c) => (deleteChat(c.req.param('id')) ? c.json({ ok: true }) : notFound('chat')))
  // Imports every chat found on this machine (Claude Code, Antigravity, claude.ai, exports in Downloads).
  .post('/scan', async (c) => c.json({ report: await scanLocal() }))
  // An export file picked or dropped on the page.
  .post(
    '/import',
    validator('form', (v) => {
      const file = v.file
      if (!(file instanceof File)) bad('file is required')
      if (file.size > MAX_UPLOAD) bad('file too large')
      return { file }
    }),
    async (c) => {
      const { file } = c.req.valid('form')
      try {
        return c.json({ report: await importUpload(file.name, Buffer.from(await file.arrayBuffer())) })
      } catch (err) {
        bad((err as Error).message)
      }
    },
  )
  .get('/settings', (c) => c.json(publicSettings()))
  .patch(
    '/settings',
    validator('json', (v) => {
      const o = obj(v)
      const key = o.claudeSessionKey
      if (key !== undefined && key !== null && typeof key !== 'string') bad('claudeSessionKey must be a string or null')
      // Pasted as the whole cookie ("sessionKey=sk-ant-…") or just its value.
      const value = typeof key === 'string' ? key.trim().replace(/^sessionKey=/, '').replace(/;.*$/, '') : key
      return defined({ autoScan: optBool(o, 'autoScan'), claudeSessionKey: value }) as { autoScan?: boolean; claudeSessionKey?: string | null }
    }),
    (c) => {
      const { autoScan, claudeSessionKey } = c.req.valid('json')
      saveSettings({ ...(autoScan !== undefined && { autoScan }), ...(claudeSessionKey !== undefined && { claudeSessionKey: claudeSessionKey || undefined }) })
      return c.json(publicSettings())
    },
  )

const app = new Hono()
if (process.env.NODE_ENV !== 'test') app.use('/api/*', logger())
app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status)
  console.error(err)
  return c.json({ error: 'internal error' }, 500)
})

const routes = app.route('/api', api)
export type AppType = typeof routes

app.notFound((c) => c.json({ error: 'not found' }, 404))

if (process.env.NODE_ENV !== 'test') startAutoScan()

export default app
