import { useEffect, useMemo } from 'react'
import { ancestors, buildTagTree, SIGIL, tagCounts, type TagKind, type TagTreeNode } from '../../../shared/tags.ts'
import type { YtLibraryDTO } from '../../../shared/types.ts'
import { persistedStore, useStore } from '../../client/store.ts'
import { setYtFilter, youtubeStore, type YtFilter } from '../../client/youtube.ts'
import styles from './TagTree.module.css'

// The tree on the left of the listing: everything, the uncategorized videos, every category path, then every tag path.
// Whether it's shown and which branches are open are kept per browser.

interface TreeState {
  open: boolean
  /** Open branches: category paths as they are, tag paths with their '#'. */
  expanded: string[]
}

const branchKey = (kind: TagKind, path: string) => (kind === 'tag' ? SIGIL.tag + path : path)

/** Narrow enough that the tree overlays the grid instead of sitting beside it (matches the CSS). */
const NARROW = '(max-width: 719px)'
const narrow = () => typeof matchMedia === 'function' && matchMedia(NARROW).matches

const reviveTree = (s: unknown): TreeState => {
  const o = (s ?? {}) as Partial<TreeState>
  return {
    open: typeof o.open === 'boolean' ? o.open : !narrow(),
    expanded: Array.isArray(o.expanded) ? o.expanded.filter((p): p is string => typeof p === 'string') : [],
  }
}

export const tagTreeStore = persistedStore<TreeState>('youtube.tagTree.v1', reviveTree(null), reviveTree)

export const toggleTagTree = () => tagTreeStore.set((s) => ({ ...s, open: !s.open }))

const setExpanded = (path: string, on: boolean) =>
  tagTreeStore.set((s) => {
    if (s.expanded.includes(path) === on) return s
    return { ...s, expanded: on ? [...s.expanded, path] : s.expanded.filter((p) => p !== path) }
  })

/** Picks a filter; on a narrow page the overlaid tree gets out of the way. */
function choose(filter: YtFilter) {
  setYtFilter(filter)
  if (narrow()) tagTreeStore.set((s) => ({ ...s, open: false }))
}

export function TagTree({ lib }: { lib: YtLibraryDTO }) {
  const filter = useStore(youtubeStore, (s) => s.filter)
  const expanded = useStore(tagTreeStore, (s) => s.expanded)
  const open = new Set(expanded)
  const trees = useMemo(
    () => ({
      category: buildTagTree(lib.categories.filter((t) => t.active > 0)),
      tag: buildTagTree(lib.tags.filter((t) => t.active > 0)),
    }),
    [lib],
  )
  const counts = useMemo(
    () => ({
      category: tagCounts(lib.videos.map((v) => ({ tags: v.category ? [v.category] : [] }))),
      tag: tagCounts(lib.videos),
    }),
    [lib],
  )
  const uncategorized = useMemo(() => lib.videos.filter((v) => !v.category).length, [lib])
  const selected = filter?.kind === 'category' || filter?.kind === 'tag' ? filter : null

  // A category or tag chosen elsewhere (a card, the video page) opens the branches down to it.
  useEffect(() => {
    if (selected) for (const p of ancestors(selected.path)) setExpanded(branchKey(selected.kind, p), true)
  }, [selected?.kind, selected?.path])

  const row = (kind: TagKind, node: TagTreeNode, depth: number) => {
    const hasKids = node.children.length > 0
    const key = branchKey(kind, node.path)
    const isOpen = hasKids && open.has(key)
    const on = selected?.kind === kind && selected.path === node.path
    return (
      <li key={node.path}>
        <div className={`${styles.row} ${on ? styles.on : ''}`} style={{ paddingLeft: 4 + depth * 14 }}>
          {hasKids ? (
            <button className={styles.twisty} aria-expanded={isOpen} aria-label={isOpen ? `Collapse ${node.path}` : `Expand ${node.path}`} onClick={() => setExpanded(key, !isOpen)}>
              <Chevron open={isOpen} />
            </button>
          ) : (
            <span className={styles.twisty} />
          )}
          <button className={styles.label} title={SIGIL[kind] + node.path} onClick={() => choose({ kind, path: node.path })}>
            <span className={styles.name}>{node.name}</span>
            <span className={styles.count}>{counts[kind].get(node.path) ?? 0}</span>
          </button>
        </div>
        {isOpen && <ul>{node.children.map((c) => row(kind, c, depth + 1))}</ul>}
      </li>
    )
  }

  return (
    <aside className={styles.tree} aria-label="Tags">
      <div className={`${styles.row} ${filter === null ? styles.on : ''}`}>
        <button className={`${styles.label} ${styles.top}`} onClick={() => choose(null)}>
          <span className={styles.name}>All videos</span>
          <span className={styles.count}>{lib.videos.length}</span>
        </button>
      </div>
      <div className={`${styles.row} ${filter?.kind === 'uncategorized' ? styles.on : ''}`}>
        <button className={`${styles.label} ${styles.top}`} onClick={() => choose({ kind: 'uncategorized' })} title="Videos without a category">
          <span className={styles.name}>Uncategorized</span>
          <span className={styles.count}>{uncategorized}</span>
        </button>
      </div>
      <h2 className={styles.heading}>Categories</h2>
      {trees.category.length ? <ul>{trees.category.map((n) => row('category', n, 0))}</ul> : <p className={styles.none}>No categories yet.</p>}
      <h2 className={styles.heading}>Tags</h2>
      {trees.tag.length ? <ul>{trees.tag.map((n) => row('tag', n, 0))}</ul> : <p className={styles.none}>No tags yet. Add them on a video's page.</p>}
    </aside>
  )
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden style={{ transform: open ? 'rotate(90deg)' : undefined }}>
      <path d="M6 3.5 10.5 8 6 12.5" />
    </svg>
  )
}

export function MenuIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
      <path d="M4 6h16M4 12h16M4 18h16" />
    </svg>
  )
}
