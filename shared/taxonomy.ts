// Tags and categories on everything (server/lib/taxonomy.ts). The Logs' tags and categories are the app's: an entry
// carries them itself; what the other tabs hold is linked to them by kind and id.

/** What can carry tags and a category besides entries. `activity` is a 5-minute slot of computer time (its id: the slot's start, epoch ms). */
export const ITEM_KINDS = ['task', 'note', 'checklist', 'event', 'transaction', 'message', 'web', 'youtube', 'ai', 'trip', 'place', 'board', 'activity'] as const
export type ItemKind = (typeof ITEM_KINDS)[number]

export const KIND_LABELS: Record<ItemKind, string> = {
  task: 'Tasks',
  note: 'Progress notes',
  checklist: 'Checklists',
  event: 'Events',
  transaction: 'Transactions',
  message: 'Messages',
  web: 'Web visits',
  youtube: 'Videos watched',
  ai: 'AI chats',
  trip: 'Trips',
  place: 'Places',
  board: 'Image boards',
  activity: 'Computer time',
}

/** What each row of a tab carries. */
export interface Tagged {
  tags: string[]
  /** Its category (one of the Logs' categories), if filed under one. */
  area: string | null
}

/** What a rule can look at, per kind: the field's name and how it reads. */
export const RULE_FIELDS: Partial<Record<ItemKind, Record<string, string>>> = {
  web: { url: 'Address', title: 'Title' },
  youtube: { channel: 'Channel', title: 'Title' },
  ai: { source: 'Source', title: 'Title' },
  message: { counterpart: 'Who', subject: 'Subject' },
  transaction: { payee: 'Payee', notes: 'Notes' },
  event: { title: 'Title', location: 'Location' },
  task: { text: 'Text' },
}

/** A row of `kind` whose `field` contains `pattern` (any case) gets `tag`, when it comes in. */
export interface TagRuleDTO {
  id: number
  kind: ItemKind
  field: string
  pattern: string
  tag: string
}

/** Something from another tab that carries a tag, as the Logs' tags pane lists it. */
export interface TaggedItemDTO {
  kind: ItemKind
  id: string
  title: string
  /** When it happened: epoch ms, or null when it has no time (a checklist). */
  at: number | null
  tags: string[]
}

/** PUT /api/taxonomy/items: what to change on the items. */
export interface TagChange {
  kind: ItemKind
  ids: (string | number)[]
  /** Replaces the tags… */
  set?: string[]
  /** …or adds and removes some. */
  add?: string[]
  remove?: string[]
  /** Files them under a category (null: none). */
  area?: string | null
}
