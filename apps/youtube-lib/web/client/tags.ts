import { useEffect } from 'react'
import type { TagInfo } from '../../shared/types.ts'
import { api, unwrap } from './api.ts'
import { createStore, useStore } from './store.ts'
import { ytRevision } from './youtube.ts'

// One shared copy of the tag list (for autocomplete), refetched once per catalog revision however many
// components use it.

const tagsStore = createStore<TagInfo[]>([])
let loadedRev = -1

export function useAllTags(): TagInfo[] {
  const rev = useStore(ytRevision, (n) => n)
  useEffect(() => {
    if (loadedRev === rev) return
    loadedRev = rev
    unwrap(api.tags.$get()).then(
      (d) => tagsStore.set(() => d.tags),
      () => {
        loadedRev = -1
      },
    )
  }, [rev])
  return useStore(tagsStore, (s) => s)
}
