import { useEffect } from 'react'
import type { TagKind } from '../../shared/tags.ts'
import type { TagInfo } from '../../shared/types.ts'
import { api, unwrap } from './api.ts'
import { createStore, useStore } from './store.ts'
import { ytRevision } from './youtube.ts'

// One shared copy of the category and tag lists (for autocomplete), refetched once per catalog revision however many
// components use them.

const tagsStore = createStore<Record<TagKind, TagInfo[]>>({ category: [], tag: [] })
let loadedRev = -1

export function useAllTags(kind: TagKind): TagInfo[] {
  const rev = useStore(ytRevision, (n) => n)
  useEffect(() => {
    if (loadedRev === rev) return
    loadedRev = rev
    unwrap(api.tags.$get()).then(
      (d) => tagsStore.set(() => ({ category: d.categories, tag: d.tags })),
      () => {
        loadedRev = -1
      },
    )
  }, [rev])
  return useStore(tagsStore, (s) => s[kind])
}
