import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

// app.db: YouTube videos imported from playlists, with the user's notes, kept comments, pasted images and tags.
// Which playlist a video came from is not kept.

export const ytPlaylists = sqliteTable('playlists', {
  id: text('id').primaryKey(), // YouTube's list id (PL…)
  title: text('title').notNull(),
  channel: text('channel'),
  createdAt: integer('created_at').notNull(),
  lastImportAt: integer('last_import_at'),
  lastImportCount: integer('last_import_count'), // videos in the playlist at the last import
  lastError: text('last_error'),
})

export const ytVideos = sqliteTable(
  'videos',
  {
    id: text('id').primaryKey(), // YouTube's video id
    title: text('title').notNull(),
    channel: text('channel').notNull().default(''),
    channelUrl: text('channel_url'),
    channelAvatar: text('channel_avatar'),
    channelId: text('channel_id'), // UC…, when the import source gives it
    duration: text('duration'), // "15:25", as YouTube shows it
    views: text('views'), // "3.7M views", as of the last import
    published: text('published'), // "4 years ago", as of the last import (without an API key)
    publishedAt: integer('published_at'), // when YouTube published it (epoch ms; from the Data API)
    // When it was added to a playlist: from the Data API, or without a key, when an import first saw it. The
    // earliest playlist wins when it is in several.
    addedAt: integer('added_at').notNull(), // epoch ms
    addedDate: text('added_date').notNull(), // local YYYY-MM-DD of addedAt
    importedAt: integer('imported_at').notNull().default(0), // first imported (epoch ms)
    notes: text('notes').notNull().default(''), // markdown
    activeImageId: text('active_image_id'),
    // Comments worth keeping (markdown, plus screenshots in images under 'comments').
    comments: text('comments').notNull().default(''),
    commentsActiveImageId: text('comments_active_image_id'),
    // Thumbnail files under data/assets, downloaded once: the largest YouTube has (thumbSize: maxres = 1280×720,
    // sd = 640×480, hq = 480×360) for the video page, and a 480×360 one for the grid. thumbSize null = not
    // downloaded yet (retried by the next import); 'none' = YouTube has none (a removed video).
    thumb: text('thumb'),
    thumbSmall: text('thumb_small'),
    thumbSize: text('thumb_size', { enum: ['maxres', 'sd', 'hq', 'none'] }),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [index('videos_added_idx').on(t.addedDate, t.addedAt)],
)

// Images and gifs pasted into a video's notes or comments; files live under data/assets.
export const ytImages = sqliteTable(
  'images',
  {
    id: text('id').primaryKey(),
    videoId: text('video_id')
      .notNull()
      .references(() => ytVideos.id, { onDelete: 'cascade' }),
    section: text('section', { enum: ['notes', 'comments'] }).notNull().default('notes'),
    file: text('file').notNull(),
    mime: text('mime').notNull(),
    position: real('position').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('images_video_idx').on(t.videoId, t.position)],
)

// Categories ($, one per video; the imported tags became these) and the user's own tags (#), told apart by kind.
export const tags = sqliteTable(
  'tags',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    kind: text('kind', { enum: ['category', 'tag'] })
      .notNull()
      .default('category'),
    // Full slash-separated path ("build/well/drilling"); ancestors are implicit.
    path: text('path').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('tags_kind_path_unique').on(t.kind, t.path)],
)

export const videoTags = sqliteTable(
  'video_tags',
  {
    videoId: text('video_id')
      .notNull()
      .references(() => ytVideos.id, { onDelete: 'cascade' }),
    tagId: integer('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(), // display order
  },
  (t) => [primaryKey({ columns: [t.videoId, t.tagId] }), index('video_tags_tag_idx').on(t.tagId)],
)
