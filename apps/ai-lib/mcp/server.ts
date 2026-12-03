// MCP server for Claude Desktop (stdio). Reads the chat library (data/app.db, the same database the web app shows)
// and can run an import. stdout carries the protocol: log only to stderr.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { CHAT_SOURCES, SOURCE_LABEL, type ChatDTO, type ChatMessage, type ChatSummary, type ImportReport } from '../shared/types.ts'
import { getChat, listChats, promptDays, scanLocal, sourceCounts } from '../web/server/lib/ai/importer.ts'

const WEB_URL = process.env.AILIB_WEB_URL ?? 'http://localhost:5190'

export const INSTRUCTIONS = `ai-lib is the user's library of every chat they had with four AIs (web view: ${WEB_URL}):
${CHAT_SOURCES.map((s) => `- ${s}: ${SOURCE_LABEL[s]}`).join('\n')}
claude-chat holds claude.ai and Claude Desktop chats, so this conversation itself shows up there after the next sync.
Find chats with list_chats (by source, date range, title words) or search_chats (words anywhere in a transcript, with
snippets), then read one with get_chat. Transcripts can be long: get_chat pages by prompt (fromPrompt, prompts).
Dates are YYYY-MM-DD, local time. Every chat has a link to it in the web view; give the user that link when you refer to one.
New chats are imported every few minutes in the background; scan_sources imports right away.`

const text = (value: unknown) => ({ content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value) }] })

/** Tool errors go back to Claude as an error result rather than a protocol failure. */
function safe<A>(fn: (args: A) => Promise<ReturnType<typeof text>> | ReturnType<typeof text>) {
  return async (args: A) => {
    try {
      return await fn(args)
    } catch (e) {
      console.error(e)
      return { ...text(e instanceof Error ? e.message : String(e)), isError: true }
    }
  }
}

export const chatLink = (id: string, turn?: number) => `${WEB_URL}/?chat=${encodeURIComponent(id)}${turn !== undefined ? `&turn=${turn}` : ''}`

const row = (c: ChatSummary) => ({ id: c.id, source: c.source, title: c.title, date: c.date, prompts: c.turns, link: chatLink(c.id) })

type Match = { prompt: number; role: ChatMessage['role']; snippet: string; link: string }

const source = z.enum(CHAT_SOURCES)
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD')

/** Up to `max` characters around the first match of any word of `q` in `s`. */
export function snippet(s: string, q: string, max = 200): string | null {
  const lower = s.toLowerCase()
  const at = Math.min(...q.toLowerCase().split(/\s+/).filter(Boolean).map((w) => lower.indexOf(w)).filter((i) => i >= 0))
  if (!Number.isFinite(at)) return null
  const from = Math.max(0, at - max / 3)
  const out = s.slice(from, from + max).replace(/\s+/g, ' ').trim()
  return (from > 0 ? '…' : '') + out + (from + max < s.length ? '…' : '')
}

/** The messages of prompts [from, from + count) with each reply, and the prompt index each message belongs to. */
export function promptRange(chat: ChatDTO, from: number, count: number) {
  let n = -1
  const out: (Pick<ChatMessage, 'role' | 'text' | 'ts' | 'attachments'> & { prompt: number; tools?: string[] })[] = []
  for (const m of chat.messages) {
    if (m.role === 'user') n++
    if (n < from || n >= from + count) continue
    out.push({
      prompt: Math.max(n, 0),
      role: m.role,
      text: m.text,
      ts: m.ts,
      ...(m.attachments?.length && { attachments: m.attachments.map((a) => ({ name: a.name, ...(a.meta && { meta: a.meta }) })) }),
      ...(m.images?.length && { images: m.images.length }),
      ...(m.tools?.length && { tools: m.tools.map((t) => `${t.name}${t.summary ? `: ${t.summary}` : ''}`) }),
    })
  }
  return out
}

export function createServer() {
  const server = new McpServer({ name: 'ai-lib', version: '0.1.0' }, { instructions: INSTRUCTIONS })

  server.registerTool(
    'list_chats',
    {
      title: 'List AI chats',
      description: 'Chats newest first: id, source, title, date (the day it started), number of prompts, and a link. Filter by source, date range and words in the title.',
      inputSchema: {
        source: source.optional(),
        from: day.optional().describe('Started on or after this day'),
        to: day.optional().describe('Started on or before this day'),
        query: z.string().optional().describe('Words that must all appear in the title'),
        limit: z.number().int().min(1).max(500).optional().describe('Default 50'),
        offset: z.number().int().min(0).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    safe(({ source, from, to, query, limit = 50, offset = 0 }) => {
      const chats = listChats({ source, from, to, q: query })
      return text({ total: chats.length, offset, chats: chats.slice(offset, offset + limit).map(row) })
    }),
  )

  server.registerTool(
    'search_chats',
    {
      title: 'Search AI chat transcripts',
      description: 'Chats whose transcript (prompts, replies, attachments) contains every word of the query, newest first, each with a snippet around the first match.',
      inputSchema: {
        query: z.string().trim().min(1),
        source: source.optional(),
        from: day.optional(),
        to: day.optional(),
        limit: z.number().int().min(1).max(100).optional().describe('Default 20'),
      },
      annotations: { readOnlyHint: true },
    },
    safe(({ query, source, from, to, limit = 20 }) => {
      const words = query.toLowerCase().split(/\s+/).filter(Boolean)
      // The database narrows it down by the stored JSON, which also holds field names ("text", "role"): each
      // candidate is checked against what the chat actually says.
      const hits = listChats({ source, from, to, q: query, text: true }).flatMap((c) => {
        const chat = getChat(c.id)!
        const said = chat.messages.map((m) => [m.text, ...(m.attachments ?? []).map((a) => `${a.name} ${a.text ?? ''}`), ...(m.tools ?? []).map((t) => `${t.name}: ${t.summary}`)].join('\n'))
        const all = [chat.title, ...said].join('\n').toLowerCase()
        if (!words.every((w) => all.includes(w))) return []
        let n = -1
        for (const [i, m] of chat.messages.entries()) {
          if (m.role === 'user') n++
          const s = snippet(said[i]!, query)
          if (s) return [{ ...row(c), match: { prompt: Math.max(n, 0), role: m.role, snippet: s, link: chatLink(c.id, Math.max(n, 0)) } as Match | null }]
        }
        return [{ ...row(c), match: null as Match | null }] // only the title matched
      })
      return text({ total: hits.length, chats: hits.slice(0, limit) })
    }),
  )

  server.registerTool(
    'get_chat',
    {
      title: 'Read an AI chat',
      description:
        'One chat: its details (working directory, branch, model…) and its transcript, as messages numbered by prompt. Tool calls are one line each. Long chats come in pages: fromPrompt (0-based) and prompts (default 20).',
      inputSchema: {
        id: z.string().describe('The chat id from list_chats or search_chats'),
        fromPrompt: z.number().int().min(0).optional(),
        prompts: z.number().int().min(1).max(200).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    safe(({ id, fromPrompt = 0, prompts = 20 }) => {
      const chat = getChat(id)
      if (!chat) throw new Error(`no chat ${id}`)
      const messages = promptRange(chat, fromPrompt, prompts)
      const more = fromPrompt + prompts < chat.turns
      return text({ ...row(chat), meta: chat.meta, fromPrompt, ...(more && { next: { fromPrompt: fromPrompt + prompts } }), messages })
    }),
  )

  server.registerTool(
    'prompt_activity',
    {
      title: 'AI prompts per day',
      description: 'How many prompts the user sent per day (all four AIs together) from a day on, and how many chats each source has.',
      inputSchema: { from: day.describe('First day') },
      annotations: { readOnlyHint: true },
    },
    safe(({ from }) => text({ days: promptDays(from).sort((a, b) => a.date.localeCompare(b.date)), chatsPerSource: sourceCounts() })),
  )

  server.registerTool(
    'scan_sources',
    {
      title: 'Import new AI chats',
      description: 'Imports every chat found on this machine now (Claude Code, Antigravity, claude.ai, exports in Downloads) instead of waiting for the background scan. Answers with what changed per source.',
      inputSchema: {},
    },
    safe(async () => {
      const report: ImportReport = await scanLocal()
      return text(Object.fromEntries(Object.entries(report).map(([s, c]) => [s, { created: c.created, updated: c.updated, unchanged: c.unchanged, ...(c.errors.length && { errors: c.errors.slice(0, 10) }) }])))
    }),
  )

  return server
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await createServer().connect(new StdioServerTransport())
  console.error('ai-lib MCP server ready')
}
