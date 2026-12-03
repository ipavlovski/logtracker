import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import type { ChatMessage, ChatSource } from '../../../shared/types.ts'

// app.db: one row per imported chat, with its whole transcript. Re-imports update a chat in place (by its source's id).
export const chats = sqliteTable(
  'chats',
  {
    id: text('id').primaryKey(), // `${source}:${externalId}`
    source: text('source').$type<ChatSource>().notNull(),
    externalId: text('external_id').notNull(),
    title: text('title').notNull(),
    startedAt: integer('started_at').notNull(), // epoch ms
    updatedAt: integer('updated_at').notNull(),
    turns: integer('turns').notNull(), // user prompts
    messages: text('messages', { mode: 'json' }).$type<ChatMessage[]>().notNull(),
    meta: text('meta', { mode: 'json' }).$type<Record<string, string>>().notNull(),
    // Source file fingerprint (mtime:size), or `live:…` for claude.ai; an unchanged source is not parsed again.
    sourceStamp: text('source_stamp'),
    importedAt: integer('imported_at').notNull(),
  },
  (t) => [index('chats_started_idx').on(t.startedAt), index('chats_source_idx').on(t.source, t.startedAt)],
)
