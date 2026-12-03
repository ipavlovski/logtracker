import type { TagKind } from '../../../shared/tags.ts'
import { createStore } from '../../client/store.ts'

// Pending category or tag operation; the dialog for it is rendered once at the app root.

export type TagOp = { kind: TagKind } & ({ op: 'rename' | 'merge' | 'delete'; tag: string } | { op: 'branch'; tag: string; videoIds: string[] })

export const tagOpStore = createStore<TagOp | null>(null)

export const startTagOp = (op: TagOp | null) => tagOpStore.set(() => op)
