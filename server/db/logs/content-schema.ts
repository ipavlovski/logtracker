import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import type { CaptureFields } from '../../../shared/logs/types.ts'

// content.db: the notes. Every item is an entry, on a day, with one category, one project, any number of tags and its child
// nodes, which hold its content (text, images, gifs and videos). An entry captured from a page with the Chrome
// extension (extension/, server/lib/captures.ts) also has the page's url and what its handler read from it.
// (Bookmarks and the image board became plain entries in 0018_entries_only; videos and AI chats moved out to
// youtube-lib and ai-lib in 0017_split_ai_youtube.)

// The categories an entry can be filed under (one at most), in display order.
export const categories = sqliteTable('categories', {
  name: text('name').primaryKey(),
  position: real('position').notNull(),
  color: text('color'), // #rrggbb; none takes one from the theme's series
  createdAt: integer('created_at').notNull(),
})

export const entries = sqliteTable(
  'entries',
  {
    id: text('id').primaryKey(),
    category: text('category').references(() => categories.name, { onUpdate: 'cascade', onDelete: 'set null' }),
    project: text('project'), // what it is part of: a project's path as typed, "a/b" (at most one); free-form, unlike the categories
    date: text('date').notNull(), // YYYY-MM-DD journal day
    title: text('title').notNull().default(''),
    position: real('position').notNull(), // fractional order within the day, so inserts never renumber neighbours
    archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
    // A captured page: its url (the title links to it), what makes two captures the same page (`<handler>:<key>`,
    // see shared/handlers.ts), its favicon (a file under data/assets), and what the handler read from it.
    url: text('url'),
    linkKey: text('link_key'),
    icon: text('icon'),
    fields: text('fields', { mode: 'json' }).$type<CaptureFields>().notNull().default({}),
    publishedAt: integer('published_at'), // when the page says it was posted (epoch ms)
    // An entry titled "TASK: …" is a task too (shared/tasks.ts): when it was ticked (epoch ms), and the day it is due.
    doneAt: integer('done_at'),
    due: text('due'),
    createdAt: integer('created_at').notNull(), // epoch ms
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [index('entries_date_idx').on(t.date, t.position), index('entries_category_idx').on(t.category), index('entries_project_idx').on(t.project), uniqueIndex('entries_link_key_idx').on(t.linkKey)],
)

export const nodes = sqliteTable(
  'nodes',
  {
    id: text('id').primaryKey(),
    entryId: text('entry_id')
      .notNull()
      .references(() => entries.id, { onDelete: 'cascade' }),
    content: text('content').notNull().default(''), // markdown
    position: real('position').notNull(),
    archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
    // Image shown in the large preview; the first image in the gallery is the thumbnail.
    activeImageId: text('active_image_id'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [index('nodes_entry_idx').on(t.entryId, t.position)],
)

export const tags = sqliteTable('tags', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  // Full slash-separated path ("system/windows/powertoys"); ancestors are implicit.
  path: text('path').notNull().unique(),
  color: text('color'), // #rrggbb; a tag without one takes its nearest coloured ancestor's
  archived: integer('archived', { mode: 'boolean' }).notNull().default(false), // hidden from pickers
  // Kept though nothing carries it (made in Settings, or once a project). Other unused tags are dropped.
  pinned: integer('pinned', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at').notNull(),
})

export const entryTags = sqliteTable(
  'entry_tags',
  {
    entryId: text('entry_id')
      .notNull()
      .references(() => entries.id, { onDelete: 'cascade' }),
    tagId: integer('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(), // display order
  },
  (t) => [primaryKey({ columns: [t.entryId, t.tagId] }), index('entry_tags_tag_idx').on(t.tagId)],
)

// Tags and a category on what the other tabs hold (tasks, events, transactions, messages, visits, videos, chats,
// checklists, trips, activity slots: shared/taxonomy.ts). Those rows live in tracker.db, so `itemId` is their id as
// text and nothing here removes a link when its row goes (server/lib/taxonomy.ts drops them).
export const itemTags = sqliteTable(
  'item_tags',
  {
    kind: text('kind').notNull(),
    itemId: text('item_id').notNull(),
    tagId: integer('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
  },
  (t) => [primaryKey({ columns: [t.kind, t.itemId, t.tagId] }), index('item_tags_tag_idx').on(t.tagId)],
)

export const itemCategories = sqliteTable(
  'item_categories',
  {
    kind: text('kind').notNull(),
    itemId: text('item_id').notNull(),
    category: text('category')
      .notNull()
      .references(() => categories.name, { onUpdate: 'cascade', onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.kind, t.itemId] }), index('item_categories_category_idx').on(t.category)],
)

// Rules that tag what comes in: a row of `kind` whose `field` contains `pattern` (any case) gets the tag.
export const tagRules = sqliteTable('tag_rules', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  kind: text('kind').notNull(),
  field: text('field').notNull(),
  pattern: text('pattern').notNull(),
  tagId: integer('tag_id')
    .notNull()
    .references(() => tags.id, { onDelete: 'cascade' }),
  createdAt: integer('created_at').notNull(),
})

// A node's images, gifs (stored as mp4) and videos, in gallery order.
export const images = sqliteTable(
  'images',
  {
    id: text('id').primaryKey(),
    nodeId: text('node_id')
      .notNull()
      .references(() => nodes.id, { onDelete: 'cascade' }),
    file: text('file').notNull(), // file name under data/assets
    mime: text('mime').notNull(),
    // Its size, and a smaller still (a video's poster) under data/assets; none for gifs and small images. Older
    // images have neither: they're measured when shown.
    width: integer('width'),
    height: integer('height'),
    thumb: text('thumb'),
    position: real('position').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('images_node_idx').on(t.nodeId, t.position)],
)

// A day's raw notes: one markdown text per journal day, written in the editor above the day's entries. Text filed
// from it becomes an entry (and leaves it). A day without notes has no row.
export const dayNotes = sqliteTable('day_notes', {
  date: text('date').primaryKey(), // YYYY-MM-DD journal day
  content: text('content').notNull(),
  updatedAt: integer('updated_at').notNull(),
})

// ── Images tab: boards of reference images, laid out by hand (server/logs/routes/boards.ts) ──────────────────

export const boards = sqliteTable('boards', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  position: real('position').notNull(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
})

// An image (or gif, or video) on a board: its file under data/assets, as an entry's image has, and where it sits.
// One pulled in from Logs, or filed there, points at the same file (`sourceImageId` is the entry's image), so nothing
// is copied. `createdAt` is when it was added: filing suggests that day.
export const boardItems = sqliteTable(
  'board_images',
  {
    id: text('id').primaryKey(),
    boardId: text('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    file: text('file').notNull(),
    mime: text('mime').notNull(),
    width: integer('width'), // the file's own size, in pixels
    height: integer('height'),
    thumb: text('thumb'),
    sourceImageId: text('source_image_id'),
    // On the board: the top-left corner and the width it is drawn at (board units; its height follows its shape),
    // turned by `rotation` degrees about its centre, mirrored, and stacked by `z` (higher is in front).
    x: real('x').notNull(),
    y: real('y').notNull(),
    w: real('w').notNull(),
    rotation: real('rotation').notNull().default(0),
    z: integer('z').notNull().default(0),
    flipX: integer('flip_x', { mode: 'boolean' }).notNull().default(false),
    flipY: integer('flip_y', { mode: 'boolean' }).notNull().default(false),
    locked: integer('locked', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('board_images_board_idx').on(t.boardId)],
)
