import { useEffect, type CSSProperties } from 'react'
import type { CategoryInfo } from '../../../shared/logs/types.ts'
import { api, unwrap } from '../api.ts'
import { useRevision } from './bus.ts'
import { createStore, useStore } from '../../state/store.ts'

// One shared copy of the categories (in display order, with counts), refetched once per content revision.

const categoriesStore = createStore<CategoryInfo[]>([])
let loadedRev = -1

export function useCategories(): CategoryInfo[] {
  const rev = useRevision()
  useEffect(() => {
    if (loadedRev === rev) return
    loadedRev = rev
    unwrap(api.categories.$get()).then(
      (d) => categoriesStore.set(() => d.categories),
      () => {
        loadedRev = -1
      },
    )
  }, [rev])
  return useStore(categoriesStore, (s) => s)
}

/** Display order of a category: uncategorized first (bookmarks and the like), then the categories' order. */
export function categoryOrder(list: CategoryInfo[]): (name: string | null) => number {
  const order = new Map(list.map((c, i) => [c.name, i]))
  return (name) => (name === null ? -1 : (order.get(name) ?? list.length))
}

/** The default categories have a colour per theme (--cat-<name> in global.css) until one is picked in Settings. */
const THEMED = new Set(['design', 'build', 'fab', 'dev', 'notes'])

/** Sets --cat to the category's colour, for CSS that reads `var(--cat, var(--date))`: the one picked in Settings →
 *  Categories, else the theme's for the default five; others keep the default. */
export function categoryStyle(name: string | null | undefined): CSSProperties | undefined {
  if (!name) return undefined
  const own = categoriesStore.get().find((c) => c.name === name)?.color
  return own ? ({ '--cat': own } as CSSProperties) : THEMED.has(name) ? ({ '--cat': `var(--cat-${name})` } as CSSProperties) : undefined
}

/** How a category reads: capitalized ("Design", "Fab"). */
export const categoryLabel = (name: string) => name.charAt(0).toUpperCase() + name.slice(1)
