import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { and, desc, eq, gte, inArray, like, lt, or } from 'drizzle-orm'
import { toIsoDate } from '../../../shared/dates.ts'
import type { AiChatDTO, AiPrompt, ChatSource, DayCount, ImportCounts, ImportReport } from '../../../shared/types.ts'
import { db } from '../../db/client.ts'
import { aiChats } from '../../db/schema.ts'
import { runJob } from '../jobs/run.ts'
import type { Tagged } from '../../../shared/taxonomy.ts'
import { applyRulesToNew, tagged } from '../taxonomy.ts'
import { noUndo } from '../undo.ts'
import { isZip } from '../zip.ts'
import { listAntigravity, parseAntigravity } from '@logtracker/ai-sources/antigravity.ts'
import { oneLine, type ParsedChat } from '@logtracker/ai-sources/chat.ts'
import { CLAUDE_CODE_PARSE_VERSION, desktopSessions, parseClaudeCode } from '@logtracker/ai-sources/claudeCode.ts'
import { CLAUDE_RENDER_VERSION, parseClaudeConversation } from '@logtracker/ai-sources/claudeConversation.ts'
import { antigravityRoots, claudeCodeFiles, claudeDesktopSessionFiles, exportFiles } from '@logtracker/ai-sources/sources.ts'
import { fetchConversation, listConversations, NotSignedInError } from './claudeWeb.ts'

// The AI history: every chat found on this machine (Claude Code, Antigravity, claude.ai, Gemini Takeout), kept as what
// it was (source, model, title, when each prompt was sent) rather than its transcript, which ai-lib (apps/ai-lib,
// ai.localhost) keeps. The sources and parsers are ai-lib's too (packages/ai-sources).

type Outcome = 'created' | 'updated' | 'unchanged' | 'skipped'

/** sourceStamp prefix of chats synced live from claude.ai (the render version and the conversation's updated_at follow). */
const LIVE_STAMP = 'live:'

/** Where a chat lives at its source; only claude.ai chats have an address. */
function sourceUrl(source: string, externalId: string): string | null {
  return source === 'claude-chat' ? `https://claude.ai/chat/${externalId}` : null
}

/**
 * Opens the chat in its desktop app. Claude: Claude Desktop, for claude.ai chats and every Claude Code session (its Code
 * tab focuses a session it started, and imports one started elsewhere, VS Code or a terminal, on the first open).
 * Antigravity: the app itself, since it has no link to one conversation. Gemini web chats have none (Takeout keeps no
 * conversation id).
 */
export function appUrl(p: ParsedChat): string | null {
  if (p.source === 'claude-chat') return `claude://claude.ai/chat/${p.externalId}`
  if (p.source === 'gemini-code') return 'antigravity://open'
  if (p.source !== 'claude-code') return null
  // A Code-tab session: focus it; claude://resume would import a second copy of it.
  if (p.meta.desktopSessionId) return `claude://code/continue?session=${encodeURIComponent(p.meta.desktopSessionId)}`
  return `claude://resume?session=${encodeURIComponent(p.externalId)}`
}

/** Longest prompt text kept; the rest is in the source. */
const PROMPT_CHARS = 1000

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

const AI_LIB_URL = process.env.AI_LIB_WEB_URL ?? 'http://ai.localhost'

/** The chat in ai-lib, with its transcript (ai-lib keys chats as `source:externalId` too). */
export function aiLibUrl(id: string) {
  return `${AI_LIB_URL}/?chat=${encodeURIComponent(id)}`
}

/** Scans and imports are not the user's change, whatever undo step happens to be open. */
export const upsertChat = (p: ParsedChat, stamp: string | null = null): Outcome => noUndo(() => upsertChatRow(p, stamp))

function upsertChatRow(p: ParsedChat, stamp: string | null): Outcome {
  const prompts = p.messages.filter((m) => m.role === 'user')
  if (!prompts.length) return 'skipped'
  const id = `${p.source}:${p.externalId}`
  const row = {
    title: oneLine(p.title || prompts[0]!.text, 120),
    model: p.meta.model ?? null,
    startedAt: p.startedAt,
    updatedAt: p.updatedAt,
    turns: prompts.length,
    promptTimes: prompts.map((m) => m.ts ?? p.startedAt),
    prompts: prompts.map((m): AiPrompt => ({ at: m.ts ?? p.startedAt, text: oneLine(m.text || (m.attachments?.length ? `[${m.attachments.map((a) => a.name).join(', ')}]` : ''), PROMPT_CHARS) })),
    appUrl: appUrl(p),
    sourceStamp: stamp,
    importedAt: Date.now(),
  }
  const existing = db.select().from(aiChats).where(eq(aiChats.id, id)).get()
  if (!existing) {
    db.insert(aiChats)
      .values({ id, source: p.source, externalId: p.externalId, ...row })
      .run()
    return 'created'
  }
  const same =
    existing.title === row.title && existing.turns === row.turns && existing.model === row.model && existing.appUrl === row.appUrl && sameJson(existing.prompts, row.prompts)
  // An export never replaces a live sync of the same moment: it lacks the model. Either fills in missing prompts.
  const outdated =
    !!existing.prompts && (p.updatedAt < existing.updatedAt || (!stamp && !!existing.sourceStamp?.startsWith(LIVE_STAMP) && p.updatedAt <= existing.updatedAt))
  if (same || outdated) {
    if (stamp && stamp !== existing.sourceStamp) db.update(aiChats).set({ sourceStamp: stamp }).where(eq(aiChats.id, id)).run()
    return 'unchanged'
  }
  db.update(aiChats).set(row).where(eq(aiChats.id, id)).run()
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

function importParsed(report: ImportReport, list: ParsedChat[]) {
  for (const p of [...list].sort((a, b) => a.startedAt - b.startedAt)) tally(report, p.source, upsertChat(p))
}

const stampOf = (file: string) => {
  const st = statSync(file)
  return `${Math.round(st.mtimeMs)}:${st.size}`
}

const storedStamps = (ids: string[]) =>
  new Map(
    ids.length
      ? db
          .select({ id: aiChats.id, stamp: aiChats.sourceStamp })
          .from(aiChats)
          .where(inArray(aiChats.id, ids))
          .all()
          .map((r) => [r.id, r.stamp])
      : [],
  )

// ── exports (Claude data export, Google Takeout) ───────────────────────────

/** An uploaded file: Claude export (zip / conversations.json), Takeout (zip / MyActivity.json) or a Claude Code .jsonl. */
export async function importUpload(name: string, data: Uint8Array): Promise<ImportReport> {
  const report = await readUpload(name, data)
  applyRulesToNew('ai')
  return report
}

async function readUpload(name: string, data: Uint8Array): Promise<ImportReport> {
  const report: ImportReport = {}
  if (name.endsWith('.jsonl')) {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'cc-'))
    try {
      const file = path.join(dir, path.basename(name))
      writeFileSync(file, data)
      const p = await parseClaudeCode(file)
      if (p) tally(report, 'claude-code', upsertChat(p))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
    return report
  }
  const r = await runJob('parseAiUpload', name, data)
  if (!r.recognized) throw new Error(isZip(Buffer.from(data.buffer, data.byteOffset, 4)) ? `${name}: no conversations.json or Gemini MyActivity.json inside` : `${name}: not a Claude export, Gemini Takeout or Claude Code transcript`)
  importParsed(report, r.chats)
  if (r.geminiErrors.length) counts(report, 'gemini-chat').errors.push(...r.geminiErrors)
  return report
}

// ── scan of local sources ──────────────────────────────────────────────────

/** Export files already read (path → mtime:size), so the scan every 15 minutes doesn't parse them again. */
const exportsRead = new Map<string, string>()

let running: Promise<ImportReport> | null = null

/** Imports everything found on this machine. Concurrent calls share one run. */
export function scanLocal(): Promise<ImportReport> {
  return (running ??= doScan()
    .then((report) => {
      applyRulesToNew('ai')
      return report
    })
    .finally(() => (running = null)))
}

async function doScan(): Promise<ImportReport> {
  const report: ImportReport = {}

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
      const p = await parseClaudeCode(f.file, { desktop, origin: f.origin })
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
      // An export read since the app started and not changed since has nothing new.
      const stamp = stampOf(file)
      if (exportsRead.get(file) === stamp) continue
      const r = await runJob('parseAiUpload', path.basename(file), file)
      importParsed(report, r.chats)
      if (r.geminiErrors.length) counts(report, 'gemini-chat').errors.push(...r.geminiErrors)
      exportsRead.set(file, stamp)
    } catch (err) {
      fail(report, /takeout/i.test(file) ? 'gemini-chat' : 'claude-chat', path.basename(file), err)
    }
  }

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
      const p = parseClaudeConversation(await fetchConversation(listed.org, c.uuid))
      if (p) tally(report, 'claude-chat', upsertChat(p, stamp))
    } catch (err) {
      if (err instanceof NotSignedInError) return fail(report, 'claude-chat', 'claude.ai', err)
      fail(report, 'claude-chat', c.name || c.uuid, err)
    }
  }
}

// ── queries ────────────────────────────────────────────────────────────────

const toDTO = (r: typeof aiChats.$inferSelect & Tagged): AiChatDTO => ({
  id: r.id,
  source: r.source as ChatSource,
  model: r.model,
  title: r.title,
  startedAt: r.startedAt,
  updatedAt: r.updatedAt,
  turns: r.turns,
  url: sourceUrl(r.source, r.externalId),
  appUrl: r.appUrl,
  prompts: r.prompts ?? [],
  aiLibUrl: aiLibUrl(r.id),
  tags: r.tags,
  area: r.area,
})

/** Chats active in [from, to) (epoch ms), newest first; q matches the title or any prompt. */
export function listChats(from: number, to: number, q?: string, limit = 2000): AiChatDTO[] {
  const rows = db
    .select()
    .from(aiChats)
    .where(and(gte(aiChats.updatedAt, from), lt(aiChats.startedAt, to), q ? or(like(aiChats.title, `%${q}%`), like(aiChats.prompts, `%${q}%`)) : undefined))
    .orderBy(desc(aiChats.startedAt))
    .limit(limit)
    .all()
  return tagged('ai', rows).map(toDTO)
}

/** Prompts sent per local day from `from` on, across all chats. */
export function promptDays(from: string): DayCount[] {
  const since = new Date(from + 'T00:00:00').getTime()
  const counts = new Map<string, number>()
  for (const r of db.select({ times: aiChats.promptTimes }).from(aiChats).where(gte(aiChats.updatedAt, since)).all())
    for (const ts of r.times) {
      if (ts < since) continue
      const date = toIsoDate(new Date(ts))
      counts.set(date, (counts.get(date) ?? 0) + 1)
    }
  return [...counts].map(([date, count]) => ({ date, count }))
}
