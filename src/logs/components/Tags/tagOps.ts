import { createStore } from '../../../state/store.ts'

// Pending tag operation; the dialog for it is rendered once at the app root.

export type TagOp = { op: 'rename' | 'merge' | 'delete'; tag: string } | { op: 'branch'; tag: string; entryIds: string[] }

export const tagOpStore = createStore<TagOp | null>(null)

export const startTagOp = (op: TagOp | null) => tagOpStore.set(() => op)

// The same for a project; `move` puts the given entries in another one.
export type ProjectOp = { op: 'rename' | 'merge' | 'delete'; project: string } | { op: 'move'; project: string; entryIds: string[] }

export const projectOpStore = createStore<ProjectOp | null>(null)

export const startProjectOp = (op: ProjectOp | null) => projectOpStore.set(() => op)
