import { useEffect } from 'react'
import type { ProjectDTO, ProjectKind } from '../../shared/types.ts'
import { api, unwrap } from '../api.ts'
import { emitChange, useRevision } from './bus.ts'
import { createStore, useStore } from './store.ts'

// Projects, shared by every tab that tags things with one: loaded once and again after any change (the bus revision),
// in the Tasks tab's order. Colours default to the palette by position.

export const PALETTE = ['#6d9df0', '#5fb878', '#d9a25f', '#a48be0', '#e08a74', '#7fb4ad', '#d77fb0', '#e0c36b']

const store = createStore<{ list: ProjectDTO[]; rev: number }>({ list: [], rev: -1 })
let loading: number | null = null

export function useProjects(): ProjectDTO[] {
  const rev = useRevision()
  const loaded = useStore(store, (s) => s.rev)
  useEffect(() => {
    if (loaded === rev || loading === rev) return
    loading = rev
    unwrap(api.projects.$get()).then(
      (r) => store.set(() => ({ list: [...r.projects].sort((a, b) => a.position - b.position), rev })),
      () => (loading = null),
    )
  }, [rev, loaded])
  return useStore(store, (s) => s.list)
}

/** The project's own colour, or the palette's by its place in the list. */
export function projectColor(p: ProjectDTO | undefined, list: ProjectDTO[]): string {
  if (!p) return 'var(--text-faint)'
  return p.color ?? PALETTE[Math.max(0, list.findIndex((x) => x.id === p.id)) % PALETTE.length]!
}

/** Tags items of one kind with a project (null untags them). */
export async function assignProject(kind: ProjectKind, ids: (string | number)[], projectId: string | null, origin = 'projects') {
  await unwrap(api.projects.assign.$put({ json: { kind, ids, projectId } }))
  emitChange(origin)
}
