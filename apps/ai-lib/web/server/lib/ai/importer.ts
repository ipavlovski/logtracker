import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { and, desc, eq, gte, inArray, lte, or, sql, type SQL } from 'drizzle-orm'
import { toIsoDate } from '../../../../shared/dates.ts'
import type { ChatDTO, ChatMessage, ChatSource, ChatSummary, DayCount, ImportCounts, ImportReport } from '../../../../shared/types.ts'
import { db } from '../../db/client.ts'
import { chats } from '../../db/schema.ts'
import { listAntigravity, parseAntigravity } from '@logtracker/ai-sources/antigravity.ts'
import { oneLine, type ParsedChat } from '@logtracker/ai-sources/chat.ts'
import { CLAUDE_CODE_PARSE_VERSION, desktopSessions, parseClaudeCode } from '@logtracker/ai-sources/claudeCode.ts'
import { CLAUDE_RENDER_VERSION, isClaudeExport, parseClaudeConversation, parseClaudeExport } from '@logtracker/ai-sources/claudeConversation.ts'
import { isGeminiActivity, parseGeminiActivity } from '@logtracker/ai-sources/geminiTakeout.ts'
import { antigravityRoots, claudeCodeFiles, claudeDesktopSessionFiles, exportFiles } from '@logtracker/ai-sources/sources.ts'
import { saveImage } from '../images.ts'
import { fetchConversation, fetchImages, listConversations, NotSignedInError } from './claudeWeb.ts'
import { isZip, withZip, type ZipMember } from '../zip.ts'

// Every source parser produces a ParsedChat; upsertChat keeps it as one row, transcript and all. A chat is titled
// like the AI app titled it (or by its first prompt) and dated the day it started.

const promptCount = (messages: ChatMessage[]) => messages.filter((m) => m.role === 'user').length

const titleOf = (p: ParsedChat) => oneLine(p.title || p.messages.find((m) => m.role === 'user' && m.text)?.text || 'Image', 120)

type Outcome = 'created' | 'updated' | 'unchanged' | 'skipped'

/** sourceStamp prefix of chats synced live from claude.ai (the render version and the conversation's updated_at follow). */
const LIVE_STAMP = 'live:'

export function upsertChat(p: ParsedChat, stamp: string | null = null): Outcome {
  const id = `${p.source}:${p.externalId}`
  const turns = promptCount(p.messages)
  if (!turns) return 'skipped'
  const title = titleOf(p)
  const row = { title, startedAt: p.startedAt, updatedAt: p.updatedAt, turns, messages: p.messages, meta: p.meta, sourceStamp: stamp, importedAt: Date.now() }
  const existing = db.select({ title: chats.title, turns: chats.turns, updatedAt: chats.updatedAt, messages: chats.messages, sourceStamp: chats.sourceStamp }).from(chats).where(eq(chats.id, id)).get()

  if (!existing) {
    db.insert(chats)
      .values({ id, source: p.source, externalId: p.externalId, ...row })
      .run()
    return 'created'
  }

  const same = existing.title === title && existing.turns === turns && JSON.stringify(existing.messages) === JSON.stringify(p.messages)
  // An export never replaces a live sync of the same moment: it lacks the current branch and the model.
  const outdated = p.updatedAt < existing.updatedAt || (!stamp && !!existing.sourceStamp?.startsWith(LIVE_STAMP) && p.updatedAt <= existing.updatedAt)
  if (same || outdated) {
    if (stamp && stamp !== existing.sourceStamp) db.update(chats).set({ sourceStamp: stamp }).where(eq(chats.id, id)).run()
    return 'unchanged'
  }
  db.update(chats).set(row).where(eq(chats.id, id)).run()
  return 'updated'
}

// ── reports ────────────────────────────────────────────────────────────────

function counts(report: ImportReport, source: ChatSource): ImportCounts {
  return (report[source] ??= { found: 0, created: 0, updated: 0, unchanged: 0, errors: [] })
}

function tally(report: ImportReport, source: ChatSource, outcome: Outcome) {
  if (outcome === 'skipped') return
  const c = counts(report, source)
  c.found++
  c[outcome]++
}

function fail(report: ImportReport, source: ChatSource, what: string, err: unknown) {
  counts(report, source).errors.push(`${what}: ${(err as Error).message}`)
}

/** Imports one chat; what went wrong rebuilding it is reported when it is new or changed. */
function record(report: ImportReport, p: ParsedChat, stamp: string | null = null) {
  const outcome = upsertChat(p, stamp)
  tally(report, p.source, outcome)
  if ((outcome === 'created' || outcome === 'updated') && p.meta.warnings)
    for (const w of p.meta.warnings.split('\n')) counts(report, p.source).errors.push(`${oneLine(p.title || p.externalId, 60)}: ${w}`)
}

function importParsed(report: ImportReport, list: ParsedChat[]) {
  for (const p of [...list].sort((a, b) => a.startedAt - b.startedAt)) record(report, p)
}

const stampOf = (file: string) => {
  const st = statSync(file)
  return `${Math.round(st.mtimeMs)}:${st.size}`
}

const storedStamps = (ids: string[]) =>
  new Map(
    ids.length
      ? db
          .select({ id: chats.id, stamp: chats.sourceStamp })
          .from(chats)
          .where(inArray(chats.id, ids))
          .all()
          .map((r) => [r.id, r.stamp])
      : [],
  )

// ── exports (Claude data export, Google Takeout) ───────────────────────────

/** Imports chats from export files (zip or JSON); members that are not chat exports are ignored. */
function importMembers(report: ImportReport, members: ZipMember[], label: string) {
  let recognized = false
  for (const m of members) {
    const base = m.name.split('/').at(-1)!
    if (base === 'conversations.json' || (/MyActivity\.json$/i.test(m.name) && /gemini/i.test(m.name))) {
      recognized = true
      importJson(report, m.read().toString('utf8'))
    } else if (/MyActivity\.html$/i.test(m.name) && /gemini/i.test(m.name)) {
      recognized = true
      counts(report, 'gemini-chat').errors.push(`${label}: Takeout was exported as HTML; export “My Activity” again with format JSON`)
    }
  }
  return recognized
}

function importJson(report: ImportReport, text: string): boolean {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return false
  }
  if (isClaudeExport(data)) importParsed(report, parseClaudeExport(data))
  else if (isGeminiActivity(data)) importParsed(report, parseGeminiActivity(data))
  else return false
  return true
}

/** An uploaded file: Claude export (zip / conversations.json), Takeout (zip / MyActivity.json) or a Claude Code .jsonl. */
export async function importUpload(name: string, buf: Buffer): Promise<ImportReport> {
  const report: ImportReport = {}
  if (isZip(buf)) {
    if (!withZip(buf, (members) => importMembers(report, members, name))) throw new Error(`${name}: no conversations.json or Gemini MyActivity.json inside`)
  } else if (name.endsWith('.jsonl')) {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'cc-'))
    try {
      const file = path.join(dir, path.basename(name))
      writeFileSync(file, buf)
      const p = await parseClaudeCode(file, { saveImage })
      if (p) tally(report, 'claude-code', upsertChat(p))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  } else if (!importJson(report, buf.toString('utf8'))) throw new Error(`${name}: not a Claude export, Gemini Takeout or Claude Code transcript`)
  return report
}

// ── scan of local sources ──────────────────────────────────────────────────

let running: Promise<ImportReport> | null = null

/** Imports everything found on this machine. Concurrent calls share one run. */
export function scanLocal(): Promise<ImportReport> {
  return (running ??= doScan().finally(() => (running = null)))
}

async function doScan(): Promise<ImportReport> {
  const report: ImportReport = {}

  // Claude Code: skip transcripts whose file has not changed since the last import.
  const files = claudeCodeFiles()
  const desktop = desktopSessions(claudeDesktopSessionFiles())
  const known = storedStamps(files.map((f) => `claude-code:${f.sessionId}`))
  for (const f of files) {
    try {
      const stamp = `v${CLAUDE_CODE_PARSE_VERSION}:${stampOf(f.file)}`
      if (known.get(`claude-code:${f.sessionId}`) === stamp) {
        tally(report, 'claude-code', 'unchanged')
        continue
      }
      const p = await parseClaudeCode(f.file, { desktop, origin: f.origin, saveImage })
      if (p) tally(report, 'claude-code', upsertChat(p, stamp))
    } catch (err) {
      fail(report, 'claude-code', path.basename(f.file), err)
    }
  }

  for (const root of antigravityRoots()) {
    try {
      const convs = listAntigravity(root)
      const seen = storedStamps(convs.map((c) => `gemini-code:${c.id}`))
      for (const c of convs) {
        try {
          const stamp = `${stampOf(c.file)}:${c.title}`
          if (seen.get(`gemini-code:${c.id}`) === stamp) {
            tally(report, 'gemini-code', 'unchanged')
            continue
          }
          const p = parseAntigravity(c)
          if (p) tally(report, 'gemini-code', upsertChat(p, stamp))
        } catch (err) {
          fail(report, 'gemini-code', c.title || c.id, err)
        }
      }
    } catch (err) {
      fail(report, 'gemini-code', root, err)
    }
  }

  for (const file of exportFiles()) {
    try {
      if (file.endsWith('.json')) importJson(report, readFileSync(file, 'utf8'))
      else withZip(file, (members) => importMembers(report, members, path.basename(file)))
    } catch (err) {
      fail(report, /takeout/i.test(file) ? 'gemini-chat' : 'claude-chat', path.basename(file), err)
    }
  }

  // After the exports, so a chat in both ends up as claude.ai has it now.
  await syncClaudeWeb(report)
  return report
}

/** claude.ai, when the desktop app is signed in: fetches the conversations changed since the last sync. */
async function syncClaudeWeb(report: ImportReport) {
  let listed: Awaited<ReturnType<typeof listConversations>>
  try {
    listed = await listConversations()
  } catch (err) {
    return fail(report, 'claude-chat', 'claude.ai', err)
  }
  if (!listed) return
  const known = storedStamps(listed.list.map((c) => `claude-chat:${c.uuid}`))
  for (const c of listed.list) {
    const stamp = `${LIVE_STAMP}v${CLAUDE_RENDER_VERSION}:${c.updatedAt}`
    if (c.updatedAt && known.get(`claude-chat:${c.uuid}`) === stamp) {
      tally(report, 'claude-chat', 'unchanged')
      continue
    }
    try {
      const conv = await fetchConversation(listed.org, c.uuid)
      const { images, failed } = await fetchImages(listed.org, conv)
      const p = parseClaudeConversation(conv, images)
      if (p && failed.length) p.meta.warnings = [p.meta.warnings, ...failed.map((f) => `image not downloaded: ${f}`)].filter(Boolean).join('\n')
      if (p) record(report, p, stamp)
    } catch (err) {
      if (err instanceof NotSignedInError) return fail(report, 'claude-chat', 'claude.ai', err)
      fail(report, 'claude-chat', c.name || c.uuid, err)
    }
  }
}

// ── queries ────────────────────────────────────────────────────────────────

const summaryCols = {
  id: chats.id,
  source: chats.source,
  title: chats.title,
  startedAt: chats.startedAt,
  updatedAt: chats.updatedAt,
  turns: chats.turns,
}

type SummaryRow = Omit<ChatSummary, 'date'>

const toSummary = (r: SummaryRow): ChatSummary => ({ ...r, date: toIsoDate(new Date(r.startedAt)) })

const dayStart = (d: string) => new Date(d + 'T00:00:00').getTime()
const dayEnd = (d: string) => dayStart(d) + 86_400_000 - 1

export interface ChatQuery {
  source?: ChatSource
  /** Started on or after this day (YYYY-MM-DD). */
  from?: string
  /** Started on or before this day. */
  to?: string
  /** Words that must all appear in the title (or, with `text`, anywhere in the transcript). */
  q?: string
  text?: boolean
}

/** Chats newest first, filtered by `query`. */
export function listChats(query: ChatQuery = {}): ChatSummary[] {
  const where: SQL[] = []
  if (query.source) where.push(eq(chats.source, query.source))
  if (query.from) where.push(gte(chats.startedAt, dayStart(query.from)))
  if (query.to) where.push(lte(chats.startedAt, dayEnd(query.to)))
  for (const word of (query.q ?? '').trim().split(/\s+/).filter(Boolean)) {
    const pat = `%${word.replace(/[\\%_]/g, (c) => '\\' + c)}%`
    const inTitle = sql`${chats.title} LIKE ${pat} ESCAPE '\\'`
    where.push(query.text ? or(inTitle, sql`${chats.messages} LIKE ${pat} ESCAPE '\\'`)! : inTitle)
  }
  return db
    .select(summaryCols)
    .from(chats)
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(chats.startedAt))
    .all()
    .map(toSummary)
}

/** Prompts sent per local day from `from` on, across all chats; a prompt without a time counts on its chat's start. */
export function promptDays(from: string): DayCount[] {
  const since = dayStart(from)
  const rows = db.all<{ ts: number }>(sql`
    SELECT coalesce(json_extract(m.value, '$.ts'), c.started_at) AS ts
    FROM ${chats} c, json_each(c.messages) m
    WHERE json_extract(m.value, '$.role') = 'user'`)
  const counts = new Map<string, number>()
  for (const { ts } of rows) {
    if (ts < since) continue
    const date = toIsoDate(new Date(ts))
    counts.set(date, (counts.get(date) ?? 0) + 1)
  }
  return [...counts].map(([date, count]) => ({ date, count }))
}

export function getChat(id: string): ChatDTO | undefined {
  const r = db
    .select({ ...summaryCols, messages: chats.messages, meta: chats.meta })
    .from(chats)
    .where(eq(chats.id, id))
    .get()
  if (!r) return undefined
  const { messages, meta, ...rest } = r
  return { ...toSummary(rest), messages, meta }
}

export function deleteChat(id: string): boolean {
  return db.delete(chats).where(eq(chats.id, id)).run().changes > 0
}

/** How many chats each source has. */
export function sourceCounts(): Partial<Record<ChatSource, number>> {
  const rows = db.select({ source: chats.source, n: sql<number>`count(*)` }).from(chats).groupBy(chats.source).all()
  return Object.fromEntries(rows.map((r) => [r.source, r.n]))
}

