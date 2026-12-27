import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { formatJournalDate } from '../../../../shared/dates.ts'
import { allTagPaths } from '../../../../shared/logs/tags.ts'
import type { NoteHit, SearchHit } from '../../../../shared/logs/types.ts'
import { api, unwrap } from '../../api.ts'
import { useDebounced, useFetch } from '../../../hooks/useFetch.ts'
import { categoryLabel } from '../../state/categories.ts'
import { requestNoteReveal, requestReveal } from '../../state/journal.ts'
import { openDate, openQuery, openTag } from '../../state/panes.ts'
import { useProjects } from '../../state/projects.ts'
import { useStore } from '../../../state/store.ts'
import { useAllTags } from '../../state/tags.ts'
import { openSpotlight, uiStore, type SpotlightMode } from '../../state/ui.ts'
import { rankTags } from '../../tagSearch.ts'
import { mark } from '../Markdown/Markdown.tsx'
import { Modal } from '../../../components/Modal/Modal.tsx'
import { markTitle } from '../TaskTitle/TaskTitle.tsx'
import styles from './Spotlight.module.css'

export function Spotlight() {
  const mode = useStore(uiStore, (s) => s.spotlight)
  if (!mode) return null
  return <SpotlightDialog key={mode} mode={mode} />
}

type Item = { kind: 'tag'; path: string; count: number } | { kind: 'project'; name: string; count: number } | { kind: 'hit'; hit: SearchHit } | { kind: 'note'; note: NoteHit }

/** Entries whose title matches first; then, newest day first, the days' raw notes and the entries' nodes. */
function searchItems(hits: SearchHit[], notes: NoteHit[]): Item[] {
  const rest: (Item & { date: string })[] = [
    ...notes.map((note) => ({ kind: 'note' as const, note, date: note.date })),
    ...hits.filter((h) => h.nodeId).map((hit) => ({ kind: 'hit' as const, hit, date: hit.date })),
  ]
  return [...hits.filter((h) => !h.nodeId).map((hit) => ({ kind: 'hit' as const, hit })), ...rest.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))]
}

/** Projects whose name has every word typed: the ones that start with it first, then by name. */
function rankProjects<P extends { name: string }>(list: P[], query: string, limit: number): P[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const starts = (p: P) => (words[0] && p.name.toLowerCase().startsWith(words[0]) ? 0 : 1)
  return list
    .filter((p) => words.every((w) => p.name.toLowerCase().includes(w)))
    .sort((a, b) => starts(a) - starts(b))
    .slice(0, limit)
}

const PLACEHOLDER: Record<SpotlightMode, string> = {
  tags: 'Jump to tag…',
  projects: 'Jump to project…',
  search: 'Search all entries and the days’ notes…',
  all: 'Search everything: text, projects, tags…',
}

const itemKey = (item: Item) => (item.kind === 'tag' ? `tag:${item.path}` : item.kind === 'project' ? `project:${item.name}` : item.kind === 'note' ? `note:${item.note.date}` : `${item.hit.entryId}:${item.hit.nodeId}`)

function SpotlightDialog({ mode }: { mode: SpotlightMode }) {
  const [query, setQuery] = useState('')
  const [sel, setSel] = useState(0)
  const listRef = useRef<HTMLUListElement>(null)
  const close = () => openSpotlight(null)

  const tags = useAllTags()
  const counts = useMemo(() => {
    const m = new Map<string, number>()
    for (const t of tags) for (const p of allTagPaths([t])) m.set(p, (m.get(p) ?? 0) + t.active)
    return m
  }, [tags])
  const paths = useMemo(() => allTagPaths(tags), [tags])

  const q = useDebounced(query.trim(), 150)
  const projects = useProjects()
  const text = mode === 'search' || mode === 'all'
  const search = useFetch(text && q ? `search:${q}` : null, (signal) => unwrap(api.search.$get({ query: { q } }, { init: { signal } })))

  const items: Item[] = useMemo(() => {
    // Everything: a few projects and tags (once something is typed), then the text's matches.
    const all = mode === 'all'
    if (all && !query.trim()) return []
    const tagItems: Item[] = mode === 'tags' || all ? rankTags(paths, query, all ? 8 : 60).map((path) => ({ kind: 'tag', path, count: counts.get(path) ?? 0 })) : []
    const projectItems: Item[] = mode === 'projects' || all ? rankProjects(projects, query, all ? 6 : 60).map((p) => ({ kind: 'project', name: p.name, count: p.active })) : []
    const textItems = text && q ? searchItems(search.data?.hits ?? [], search.data?.notes ?? []) : []
    return [...projectItems, ...tagItems, ...textItems]
  }, [mode, text, paths, projects, query, counts, q, search.data])

  useEffect(() => setSel(0), [items])
  useEffect(() => {
    listRef.current?.children[sel]?.scrollIntoView({ block: 'nearest' })
  }, [sel])

  const choose = (item: Item | undefined, newTab: boolean) => {
    if (!item) return
    close()
    if (item.kind === 'tag') openTag(item.path, { newTab, focus: true })
    else if (item.kind === 'project') openQuery({ project: item.name }, { newTab, focus: true })
    else if (item.kind === 'note') {
      openDate(item.note.date, { newTab, focus: true })
      requestNoteReveal({ date: item.note.date, text: q.split(/\s+/)[0] ?? '' })
    } else {
      const { hit } = item
      openDate(hit.date, { newTab, focus: true })
      requestReveal({ date: hit.date, entryId: hit.entryId, nodeId: hit.nodeId ?? undefined, mode: 'flash' })
    }
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSel((s) => Math.min(s + 1, items.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSel((s) => Math.max(s - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      choose(items[sel], e.ctrlKey || e.metaKey)
    }
  }

  return (
    <Modal onClose={close} spotlight>
      <input
        className={styles.input}
        autoFocus
        value={query}
        spellCheck={false}
        placeholder={PLACEHOLDER[mode]}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <ul className={styles.list} ref={listRef}>
        {items.map((item, i) => (
          <li
            key={itemKey(item)}
            className={`${styles.item} ${i === sel ? styles.selected : ''}`}
            onMouseEnter={() => setSel(i)}
            onClick={(e) => choose(item, e.ctrlKey || e.metaKey)}
          >
            {item.kind === 'tag' ? (
              <>
                <span className={styles.tag}>#{mark(item.path, query.replace(/^#/, ''))}</span>
                <span className={styles.meta}>{item.count}</span>
              </>
            ) : item.kind === 'project' ? (
              <>
                <span className={styles.project}>{mark(item.name, query.trim().split(/\s+/)[0] ?? '')}</span>
                <span className={styles.notes}>project</span>
                <span className={styles.meta}>{item.count}</span>
              </>
            ) : item.kind === 'note' ? (
              <div className={styles.hit}>
                <div className={styles.hitHead}>
                  <span className={styles.date}>{formatJournalDate(item.note.date)}</span>
                  <span className={styles.notes}>notes</span>
                </div>
                <div className={styles.snippet}>{mark(item.note.snippet, q.split(/\s+/)[0] ?? '')}</div>
              </div>
            ) : (
              <div className={`${styles.hit} ${item.hit.archived ? styles.archived : ''}`}>
                <div className={styles.hitHead}>
                  <span className={styles.date}>{formatJournalDate(item.hit.date)}</span>
                  <span className={styles.hitTitle}>{markTitle(item.hit.title || 'untitled', q)}</span>
                  {item.hit.category && <span className={styles.category}>{categoryLabel(item.hit.category)}</span>}
                  {item.hit.tags.slice(0, 2).map((t) => (
                    <span key={t} className={styles.tag}>
                      #{t}
                    </span>
                  ))}
                </div>
                {item.hit.snippet && <div className={styles.snippet}>{mark(item.hit.snippet, q.split(/\s+/)[0] ?? '')}</div>}
              </div>
            )}
          </li>
        ))}
        {text && q && search.data && !items.length && <li className={styles.empty}>No matches.</li>}
        {mode === 'tags' && !items.length && <li className={styles.empty}>No tags match.</li>}
        {mode === 'projects' && !items.length && <li className={styles.empty}>{projects.length ? 'No projects match.' : 'No entry has a project yet.'}</li>}
      </ul>
      <div className={styles.footer}>
        <span>↑↓ select</span>
        <span>Enter open</span>
        <span>Ctrl+Enter new tab</span>
        <span>Esc close</span>
      </div>
    </Modal>
  )
}
