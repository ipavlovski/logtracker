import { useEffect } from 'react'
import type { ProjectInfo } from '../../../shared/logs/types.ts'
import { api, unwrap } from '../api.ts'
import { useRevision } from './bus.ts'
import { createStore, useStore } from '../../state/store.ts'

// One shared copy of the projects (by name, with counts), refetched once per content revision.

const projectsStore = createStore<ProjectInfo[]>([])
let loadedRev = -1

export function useProjects(): ProjectInfo[] {
  const rev = useRevision()
  useEffect(() => {
    if (loadedRev === rev) return
    loadedRev = rev
    unwrap(api.projects.$get()).then(
      (d) => projectsStore.set(() => d.projects),
      () => {
        loadedRev = -1
      },
    )
  }, [rev])
  return useStore(projectsStore, (s) => s)
}
