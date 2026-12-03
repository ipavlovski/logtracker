// The web app's server: the chats API. Astro hands it every request its pages don't handle (web/pages/[...hono].ts).
// The MCP server (mcp/server.ts) reads the same database through lib/, without going through here.
import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { logger } from 'hono/logger'
import { validator } from 'hono/validator'
import { isIsoDate } from '../../shared/dates.ts'
import { isChatSource } from '../../shared/types.ts'
import { startAutoScan } from './lib/ai/autoScan.ts'
import { deliver, nextRequests } from './lib/ai/claudeRelay.ts'
import { claudeWebConnected } from './lib/ai/claudeWeb.ts'
import { deleteChat, getChat, importUpload, listChats, promptDays, scanLocal, sourceCounts } from './lib/ai/importer.ts'
import { describeSources } from '@logtracker/ai-sources/sources.ts'
import { readImage } from './lib/images.ts'
import { publicSettings, saveSettings } from './lib/settings.ts'
import { bad, defined, notFound, obj, optBool } from './lib/validate.ts'
// How claude.ai chats get here: claude.ai answers only browsers, so Logtracker fetches them (lib/ai/claudeRelay.ts).
const CLAUDE_CHAT_HINT = 'Every chat (Claude Desktop’s too) syncs through Logtracker while it runs signed in to claude.ai (Digital → AI → Connect claude.ai).'


const MAX_UPLOAD = 2 * 1024 * 1024 * 1024

const api = new Hono()
  .get('/sources', async (c) => {
    const connected = await claudeWebConnected()
    return c.json({ sources: describeSources(CLAUDE_CHAT_HINT).map((s) => (s.source === 'claude-chat' && connected !== undefined ? { ...s, connected } : s)), counts: sourceCounts() })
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
  // Logtracker fetching claude.ai for the live sync (lib/ai/claudeRelay.ts): it long-polls for requests…
  .get('/claude-relay/next', async (c) => {
    const wait = Math.min(Math.max(Number(c.req.query('wait')) || 25, 0), 55)
    return c.json({ requests: await nextRequests(wait * 1000, c.req.raw.signal) })
  })
  // …and posts claude.ai's answer to each.
  .post(
    '/claude-relay/result',
    validator('json', (v) => {
      const o = obj(v)
      if (typeof o.id !== 'string') bad('id is required')
      for (const k of ['type', 'body', 'error'] as const) if (o[k] !== undefined && typeof o[k] !== 'string') bad(`${k} must be a string`)
      for (const k of ['status', 'retryAfter'] as const) if (o[k] !== undefined && typeof o[k] !== 'number') bad(`${k} must be a number`)
      return { ...(o as object), challenge: o.challenge === true } as Parameters<typeof deliver>[0]
    }),
    (c) => c.json({ taken: deliver(c.req.valid('json')) }),
  )
  .get('/settings', (c) => c.json(publicSettings()))
  .patch(
    '/settings',
    validator('json', (v) => defined({ autoScan: optBool(obj(v), 'autoScan') }) as { autoScan?: boolean }),
    (c) => {
      const { autoScan } = c.req.valid('json')
      saveSettings({ ...(autoScan !== undefined && { autoScan }) })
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
