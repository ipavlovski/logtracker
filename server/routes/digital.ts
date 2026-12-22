import { Hono } from 'hono'
import { validator } from 'hono/validator'
import { isIsoDate } from '../../shared/dates.ts'
import { claudeWebConnected } from '../lib/ai/claudeWeb.ts'
import { importUpload, listChats, promptDays, scanLocal } from '../lib/ai/importer.ts'
import { describeSources } from '@logtracker/ai-sources/sources.ts'
import { countPerDay, historyFiles, LIST_LIMIT, listVisits, scanChrome, topChannels, topSites } from '../lib/digital/chrome.ts'
import { fillChannels, importTakeout, listWatches } from '../lib/digital/youtube.ts'
import { bad } from '../lib/validate.ts'

const MAX_UPLOAD = 2 * 1024 * 1024 * 1024
const DAY_MS = 86_400_000

function range(q: (k: string) => string | undefined) {
  const from = Number(q('from'))
  const to = Number(q('to'))
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) bad('from and to must be epoch ms, from < to')
  if (to - from > 400 * DAY_MS) bad('range too long')
  return { from, to, q: q('q') || undefined }
}

function sinceDate(q: (k: string) => string | undefined): number {
  const from = q('from') ?? ''
  if (!isIsoDate(from)) bad('from must be YYYY-MM-DD')
  return new Date(from + 'T00:00:00').getTime()
}

const fileForm = validator('form', (v) => {
  const file = v.file
  if (!(file instanceof File)) bad('file is required')
  if (file.size > MAX_UPLOAD) bad('file too large')
  return { file }
})

// How claude.ai chats get here: the app signs in to claude.ai in a window of its own (electron/claudeWeb.ts).
const CLAUDE_CHAT_HINT = 'In the desktop app, connect claude.ai to sync every chat (Claude Desktop’s too).'

export const digitalRoutes = new Hono()
  // ── Chrome ──
  .get('/digital/chrome/visits', (c) => {
    const r = range((k) => c.req.query(k))
    return c.json(listVisits(r.from, r.to, r.q))
  })
  // The sites visited most in the range (visits per host).
  .get('/digital/chrome/sites', (c) => {
    const r = range((k) => c.req.query(k))
    return c.json({ top: topSites(r.from, r.to) })
  })
  .get('/digital/chrome/profiles', (c) => c.json({ profiles: historyFiles() }))
  .get('/digital/chrome/days', (c) => {
    const since = sinceDate((k) => c.req.query(k))
    return c.json({ days: countPerDay('web_visits', since) })
  })
  // Chrome history (YouTube watch pages included), then channels for watches without one.
  .post('/digital/scan', async (c) => {
    const chrome = await scanChrome()
    const channels = await fillChannels()
    return c.json({ chrome, channels })
  })

  // ── YouTube ──
  .get('/digital/youtube/watches', (c) => {
    const r = range((k) => c.req.query(k))
    return c.json(listWatches(r.from, r.to, r.q))
  })
  // The channels watched most in the range.
  .get('/digital/youtube/channels', (c) => {
    const r = range((k) => c.req.query(k))
    return c.json({ top: topChannels(r.from, r.to) })
  })
  .get('/digital/youtube/days', (c) => {
    const since = sinceDate((k) => c.req.query(k))
    return c.json({ days: countPerDay('yt_watches', since) })
  })
  .post('/digital/youtube/import', fileForm, async (c) => {
    const { file } = c.req.valid('form')
    try {
      return c.json(await importTakeout(file.name, new Uint8Array(await file.arrayBuffer())))
    } catch (err) {
      bad((err as Error).message)
    }
  })

  // ── AI ──
  .get('/digital/ai/chats', (c) => {
    const r = range((k) => c.req.query(k))
    const chats = listChats(r.from, r.to, r.q, LIST_LIMIT + 1)
    return c.json({ chats: chats.slice(0, LIST_LIMIT), more: chats.length > LIST_LIMIT })
  })
  .get('/digital/ai/prompt-days', (c) => {
    const from = c.req.query('from') ?? ''
    if (!isIsoDate(from)) bad('from must be YYYY-MM-DD')
    return c.json({ days: promptDays(from) })
  })
  .get('/digital/ai/sources', async (c) => {
    const connected = await claudeWebConnected()
    return c.json({ sources: describeSources(CLAUDE_CHAT_HINT).map((s) => (s.source === 'claude-chat' && connected !== undefined ? { ...s, connected } : s)) })
  })
  .post('/digital/ai/scan', async (c) => c.json({ report: await scanLocal() }))
  .post('/digital/ai/import', fileForm, async (c) => {
    const { file } = c.req.valid('form')
    try {
      return c.json({ report: await importUpload(file.name, new Uint8Array(await file.arrayBuffer())) })
    } catch (err) {
      bad((err as Error).message)
    }
  })
