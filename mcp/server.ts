import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { normalizeTag } from '../shared/logs/tags.ts'
import type { CategoryInfo, DayNoteDTO, TagInfo } from '../shared/logs/types.ts'
import type { LogsApi } from './api.ts'

// The Logtracker logs MCP server: tools for Claude Desktop (or any MCP client) to read and sort the tag set and the
// categories of the running app's Logs tab, and to read and add to a day's raw notes. Launched over stdio by mcp/main.ts; packaged as a Claude Desktop extension by
// scripts/build-mcp.ts. (Videos and AI chats moved out to youtube-lib and ai-lib, which have MCP servers of their own.)

const INSTRUCTIONS = `The Logs tab of Logtracker (the user's activity tracker and journal) holds journal entries, bookmarks and an image board.
Every entry has at most one category and any number of tags. Categories are a short fixed list (list_categories), e.g.
design, build, dev. Tags are hierarchical, lowercase paths joined by "/" (e.g. "build/well/drilling"); ancestors are
implicit, so an entry tagged "build/well/drilling" also shows under "build". Tags under "bookmark/" are the ones
bookmarks had before every type shared one tag set, still to be sorted into the main hierarchy.
Each day also has raw notes: one free text the user writes into before filing parts of it as entries (get_day_notes,
append_day_notes). Dates are YYYY-MM-DD.`

// Compact JSON: tag lists go into the model's context.
const text = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }] })

export function createServer(api: LogsApi): McpServer {
  const server = new McpServer({ name: 'logtracker-logs', version: '0.4.0' }, { instructions: INSTRUCTIONS })

  server.registerTool(
    'list_tags',
    {
      title: 'List tags',
      description: 'Every tag path, with how many entries carry exactly that path (and how many of those are archived).',
      annotations: { readOnlyHint: true },
    },
    async () => text((await api.get<{ tags: TagInfo[] }>('/tags')).tags.map((t) => ({ path: t.path, entries: t.active, ...(t.archived && { archived: t.archived }) }))),
  )

  server.registerTool(
    'list_categories',
    {
      title: 'List categories',
      description: 'The categories an entry can be filed under (at most one each), in order, with how many entries each has.',
      annotations: { readOnlyHint: true },
    },
    async () => text((await api.get<{ categories: CategoryInfo[] }>('/categories')).categories.map((c) => ({ name: c.name, entries: c.active }))),
  )

  server.registerTool(
    'move_tag',
    {
      title: 'Rename a tag',
      description: 'Renames a tag path (and everything under it) on every entry that carries it, merging into the target if it already exists.',
      inputSchema: { from: z.string(), to: z.string() },
      annotations: { destructiveHint: true },
    },
    async ({ from, to }) => {
      await api.send('POST', '/tags/rename', { from, to })
      return text({ ok: true, from: normalizeTag(from), to: normalizeTag(to) })
    },
  )

  const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD')

  server.registerTool(
    'get_day_notes',
    {
      title: "Read a day's raw notes",
      description: "The raw notes of a journal day (YYYY-MM-DD): the free text the user wrote that day, before filing any of it as entries. Empty when the day has none.",
      inputSchema: { date: day },
      annotations: { readOnlyHint: true },
    },
    async ({ date }) => text((await api.get<DayNoteDTO>(`/day-notes/${date}`)).content),
  )

  server.registerTool(
    'append_day_notes',
    {
      title: "Add to a day's raw notes",
      description: "Adds text at the end of a journal day's raw notes (YYYY-MM-DD), on a line of its own. Nothing already there is changed.",
      inputSchema: { date: day, text: z.string().min(1) },
    },
    async ({ date, text: added }) => {
      const note = await api.send<DayNoteDTO>('POST', `/day-notes/${date}/append`, { text: added })
      return text({ ok: true, date, length: note.content.length })
    },
  )

  return server
}
