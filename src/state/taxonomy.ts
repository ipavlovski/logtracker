import { useMemo } from 'react'
import { ancestors, isUnder } from '../../shared/logs/tags.ts'
import type { ItemKind, TagChange } from '../../shared/taxonomy.ts'
import { api, unwrap } from '../api.ts'
import { openTag } from '../logs/state/panes.ts'
import { useAllTags } from '../logs/state/tags.ts'
import { emitChange } from './bus.ts'
import { openTab } from './ui.ts'

// Tags and categories outside the Logs tab. They are the Logs' own (one list for the whole app: logs/state/tags.ts
// and categories.ts); here: a tag's colour, changing what a tab's rows carry, and opening a tag in Logs.

/** For tags without a colour of their own or an ancestor's: one of the theme's series colours, by name. */
const SERIES = 6

function hash(s: string): number {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return Math.abs(h)
}

/** A tag's colour: its own, else its nearest coloured ancestor's, else a series colour. */
export function useTagColor(): (tag: string | null | undefined) => string {
  const all = useAllTags()
  return useMemo(() => {
    const own = new Map(all.filter((t) => t.color).map((t) => [t.path, t.color!]))
    return (tag) => {
      if (!tag) return 'var(--text-faint)'
      for (const p of [tag, ...ancestors(tag).reverse()]) if (own.has(p)) return own.get(p)!
      return `var(--series-${(hash(tag) % SERIES) + 1})`
    }
  }, [all])
}

/** Every tag path in use, without the hidden ones (for pickers). */
export function useTagChoices(): string[] {
  const all = useAllTags()
  return useMemo(() => all.filter((t) => !t.hidden).map((t) => t.path), [all])
}

/** Sets, adds or removes tags on rows of a tab, or files them under a category. */
export async function changeTags(change: TagChange, origin = 'taxonomy') {
  await unwrap(api.taxonomy.items.$put({ json: change }))
  emitChange(origin)
}

/** Whether a row shows under a tag filter: '' is everything, 'none' the untagged. */
export function matchesTag(tags: string[], filter: string): boolean {
  if (!filter) return true
  if (filter === 'none') return !tags.length
  return tags.some((t) => isUnder(t, filter))
}

/** The tags the rows carry, with their ancestors, for a filter's choices. */
export function tagsOf(rows: { tags: string[] }[]): string[] {
  const set = new Set<string>()
  for (const r of rows) for (const t of r.tags) for (const p of [...ancestors(t), t]) set.add(p)
  return [...set].sort()
}

/** Opens a tag in the Logs tab's tags pane: its entries, and what the other tabs hold under it. */
export function openTagInLogs(tag: string, opts: { newTab?: boolean } = {}) {
  openTab('logs')
  openTag(tag, { ...opts, focus: true })
}

export type { ItemKind }
