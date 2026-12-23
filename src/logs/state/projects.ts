import { useEffect } from 'react'
import { projectTree } from '../../../shared/logs/projects.ts'
import type { ProjectInfo } from '../../../shared/logs/types.ts'
import { api, unwrap } from '../api.ts'
import { useRevision } from './bus.ts'
import { createStore, useStore } from '../../state/store.ts'

// One shared copy of the projects, refetched once per content revision: every path, the levels above the ones
// entries carry too, each with its subtree's counts (projectTree).

const projectsStore = createStore<ProjectInfo[]>([])
let loadedRev = -1

export function useProjects(): ProjectInfo[] {
  const rev = useRevision()
  useEffect(() => {
    if (loadedRev === rev) return
    loadedRev = rev
    unwrap(api.projects.$get()).then(
      (d) => projectsStore.set(() => projectTree(d.projects)),
      () => {
        loadedRev = -1
      },
    )
  }, [rev])
  return useStore(projectsStore, (s) => s)
}
