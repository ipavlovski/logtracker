// MCP server for Claude Desktop (stdio): read the catalog, categorize and tag videos, sort the trees, import new videos.
// It works on data/app.db directly (the same database the web app shows), so the web app need not be running.
// stdout carries the protocol: log only to stderr.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { cleanTags, isUnder, normalizeTag, type TagKind } from '../shared/tags.ts'
import type { YtVideoSummary } from '../shared/types.ts'
import { getVideo, importAll, library, listPlaylists, updateVideo } from '../web/server/lib/library.ts'
import { deleteTag, moveTag, tagInfos } from '../web/server/lib/tags.ts'

const WEB_URL = process.env.YTLIB_WEB_URL ?? 'http://localhost:5200'

export const INSTRUCTIONS = `youtube-lib is the user's catalog of YouTube videos imported from their playlists (web view: ${WEB_URL}), with
their own notes, kept comments, a category and tags. Each video has at most one category: a hierarchical, lowercase path
joined by "/" (e.g. "build/well/drilling", written $build/well/drilling); ancestors are implicit, so a video in
"build/well/drilling" also shows under "build". Before categorizing, read the existing categories with list_categories and
reuse them where they fit; create new paths only when nothing fits. Tags (#to-watch) are paths too, and are the user's own:
add them only when the user asks. Show the user what you plan to change before applying large batches. Each video has a
link to its page in the web view; give the user that link when you refer to one.`

const MAX_LIMIT = 500

export const videoLink = (id: string) => `${WEB_URL}/?v=${encodeURIComponent(id)}`

/** A video as the tools list it: enough to tag it by, without thumbnails and the like. */
function row(v: YtVideoSummary) {
  return {
    id: v.id,
    title: v.title,
    channel: v.channel,
    duration: v.duration,
    published: v.publishedAt ? new Date(v.publishedAt).toISOString().slice(0, 10) : v.published,
    added: v.addedDate,
    category: v.category,
    tags: v.tags,
    hasNotes: v.hasNotes,
    link: videoLink(v.id),
  }
}

const FIELDS = ['id', 'title', 'channel', 'duration', 'published', 'added', 'category', 'tags', 'hasNotes', 'link'] as const
const KIND = z.enum(['category', 'tag']).describe('category ($, one per video) or tag (#, the user’s own)')

// Compact JSON: listings of thousands of videos go into the model's context.
const text = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }] })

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

export function createServer(): McpServer {
  const server = new McpServer({ name: 'youtube-lib', version: '0.1.0' }, { instructions: INSTRUCTIONS })

  for (const kind of ['category', 'tag'] as TagKind[])
    server.registerTool(
      kind === 'category' ? 'list_categories' : 'list_tags',
      {
        title: kind === 'category' ? 'List YouTube categories' : 'List YouTube tags',
        description: `Every ${kind} path in the catalog, with how many videos carry exactly that path.`,
        annotations: { readOnlyHint: true },
      },
      safe(() => text(tagInfos(kind).map((t) => ({ path: t.path, videos: t.active })))),
    )

  server.registerTool(
    'list_videos',
    {
      title: 'List YouTube videos',
      description:
        'Videos newest added first, paged. Filters combine: uncategorized only, under a category or a tag (that path or its descendants), a channel, a date range (when added), and a text query on title and channel.',
      inputSchema: {
        uncategorized: z.boolean().optional().describe('Only videos with no category'),
        category: z.string().optional().describe('Only videos in this category path or one under it'),
        tag: z.string().optional().describe('Only videos tagged with this path or one under it'),
        channel: z.string().optional().describe('Only this channel’s videos (its name, case-insensitive)'),
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Added on or after this day'),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Added on or before this day'),
        query: z.string().optional().describe('Case-insensitive text to find in the title or channel'),
        limit: z.number().int().min(1).max(MAX_LIMIT).optional().describe(`Page size (default 100, max ${MAX_LIMIT})`),
        offset: z.number().int().min(0).optional().describe('Videos to skip (default 0)'),
        fields: z.array(z.enum(FIELDS)).min(1).optional().describe('Only these fields per video (default all); e.g. ["id","title","channel"] for a slim listing'),
      },
      annotations: { readOnlyHint: true },
    },
    safe(({ uncategorized, category, tag, channel, from, to, query, limit = 100, offset = 0, fields }) => {
      const cat = category && normalizeTag(category)
      const root = tag && normalizeTag(tag)
      const q = query?.trim().toLowerCase()
      const ch = channel?.trim().toLowerCase()
      const videos = library().videos.filter(
        (v) =>
          (!uncategorized || !v.category) &&
          (!cat || (!!v.category && isUnder(v.category, cat))) &&
          (!root || v.tags.some((t) => isUnder(t, root))) &&
          (!ch || v.channel.toLowerCase() === ch) &&
          (!from || v.addedDate >= from) &&
          (!to || v.addedDate <= to) &&
          (!q || v.title.toLowerCase().includes(q) || v.channel.toLowerCase().includes(q)),
      )
      const pick = (r: ReturnType<typeof row>) => (fields ? Object.fromEntries(fields.map((f) => [f, r[f]])) : r)
      return text({ total: videos.length, offset, videos: videos.slice(offset, offset + limit).map((v) => pick(row(v))) })
    }),
  )

  server.registerTool(
    'get_video',
    {
      title: 'Get a YouTube video',
      description: "One video with the user's own notes and kept comments (markdown).",
      inputSchema: { id: z.string().describe('The YouTube video id') },
      annotations: { readOnlyHint: true },
    },
    safe(({ id }) => {
      const v = getVideo(id)
      if (!v) throw new Error(`no video ${id}`)
      return text({ ...row(v), url: `https://www.youtube.com/watch?v=${v.id}`, views: v.views, notes: v.notes, comments: v.comments })
    }),
  )

  server.registerTool(
    'set_category',
    {
      title: 'Categorize YouTube videos',
      description: 'Sets the category of one or more videos (null clears it); a video has one, so this replaces its current one. Answers with how many were updated and the ones that failed.',
      inputSchema: {
        items: z.array(z.object({ id: z.string(), category: z.string().nullable() })).min(1).describe('Videos and their category paths'),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    safe(({ items }) => {
      let updated = 0
      const errors: { id: string; error: string }[] = []
      for (const { id, category } of items) {
        try {
          if (!getVideo(id)) throw new Error('video not found')
          updateVideo(id, { category })
          updated++
        } catch (err) {
          errors.push({ id, error: (err as Error).message })
        }
      }
      return text({ updated, ...(errors.length && { errors }) })
    }),
  )

  server.registerTool(
    'set_tags',
    {
      title: 'Tag YouTube videos',
      description:
        'Sets the user’s own tags of one or more videos (only when the user asks). mode "add" (default) keeps their current tags and appends these; "replace" overwrites them (an empty list clears them). Answers with how many were updated and the ones that failed.',
      inputSchema: {
        items: z.array(z.object({ id: z.string(), tags: z.array(z.string()) })).min(1).describe('Videos and their tags'),
        mode: z.enum(['add', 'replace']).optional(),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    safe(({ items, mode = 'add' }) => {
      let updated = 0
      const errors: { id: string; error: string }[] = []
      // One at a time: each is its own transaction, and a bad id shouldn't stop the rest.
      for (const { id, tags } of items) {
        try {
          const old = getVideo(id)?.tags
          if (!old) throw new Error('video not found')
          updateVideo(id, { tags: cleanTags(mode === 'add' ? [...old, ...tags] : tags) })
          updated++
        } catch (err) {
          errors.push({ id, error: (err as Error).message })
        }
      }
      // Just a count: echoing every video back would fill the context on large batches.
      return text({ updated, ...(errors.length && { errors }) })
    }),
  )

  server.registerTool(
    'move_tag',
    {
      title: 'Rename a category or tag',
      description: 'Renames a category or tag path (and everything under it) on every video that carries it, merging into the target if it already exists.',
      inputSchema: { kind: KIND, from: z.string(), to: z.string() },
      annotations: { destructiveHint: true },
    },
    safe(({ kind, from, to }) => {
      const f = normalizeTag(from)
      const t = normalizeTag(to)
      if (!f || !t) throw new Error('from and to must be paths')
      moveTag(kind, f, t)
      return text({ ok: true, from: f, to: t })
    }),
  )

  server.registerTool(
    'delete_tag',
    {
      title: 'Delete a category or tag',
      description: 'Removes a category or tag path and everything under it from every video (the videos stay).',
      inputSchema: { kind: KIND, tag: z.string().describe('The path') },
      annotations: { destructiveHint: true },
    },
    safe(({ kind, tag }) => {
      const t = normalizeTag(tag)
      if (!t) throw new Error('not a path')
      return text({ ok: true, tags: deleteTag(kind, t) })
    }),
  )

  server.registerTool(
    'import_playlists',
    {
      title: 'Import new YouTube videos',
      description: 'Imports the new videos of every playlist the catalog follows now, instead of waiting for the background import. Answers per playlist with how many were added.',
      inputSchema: {},
    },
    safe(async () => {
      const results = await importAll()
      return text({
        playlists: listPlaylists().map((p) => p.title),
        results: results.map((r) => ({ playlist: r.title, found: r.found, added: r.added, ...(r.error && { error: r.error }) })),
      })
    }),
  )

  return server
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await createServer().connect(new StdioServerTransport())
  console.error('youtube-lib MCP server ready')
}
