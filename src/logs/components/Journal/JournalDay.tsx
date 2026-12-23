import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { formatJournalDate, today, weekday } from '../../../../shared/dates.ts'
import type { EntryDTO } from '../../../../shared/logs/types.ts'
import { createEntry, pasteAsEntry } from '../../actions.ts'
import { pasteMedia } from '../../media.ts'
import { activeJournalDate, panesStore } from '../../state/panes.ts'
import { matches } from '../../markdown.ts'
import { useCommand } from '../../state/commands.ts'
import { dayFoldStore, foldStore, setFolded } from '../../state/fold.ts'
import { categoryOrder, categoryStyle, useCategories } from '../../state/categories.ts'
import { journalStore, requestReveal, setCursor } from '../../state/journal.ts'
import { useStore } from '../../../state/store.ts'
import { useTabActive } from '../../../state/tabActive.ts'
import { prefsStore } from '../../state/ui.ts'
import { DayNote } from '../DayNote/DayNote.tsx'
import { gridItems, ImageGrid } from '../ImageGrid/ImageGrid.tsx'
import { DayContext, type DayApi, type FocusRequest, type FocusTarget } from './dayContext.ts'
import { EntryCard } from './EntryCard.tsx'
import { useDay } from './useDay.ts'
import styles from './Journal.module.css'

interface Props {
  date: string
  find: string
}

/**
 * One journal day: its date, its raw notes (a text editor, DayNote), and under them its entries, grouped by category
 * (in the categories' order, uncategorized last), each with its child nodes. The entries scroll; the rest stays put.
 */
export function JournalDay({ date, find }: Props) {
  const tabActive = useTabActive()
  const { entries, error, actions } = useDay(date)
  const [focus, setFocus] = useState<FocusTarget | null>(null)
  const [flashId, setFlashId] = useState<string | null>(null)
  const reveal = useStore(journalStore, (s) => s.reveal)
  const nonce = useRef(0)
  const q = find.trim()
  // Folded entries show only their title and tags. A find (ctrl+f) shows its matches regardless.
  const foldedIds = useStore(foldStore, (s) => s.folded)
  const folded = useMemo(() => new Set(q ? [] : foldedIds), [foldedIds, q])
  const foldedRef = useRef(folded)
  foldedRef.current = folded

  const focusTo = useCallback((t: FocusRequest | null) => setFocus(t && { ...t, n: ++nonce.current }), [])

  // The find (ctrl+f); the node being edited always stays visible.
  const visible = useMemo(() => {
    if (!q) return entries ?? []
    const editingId = focus?.kind === 'node' ? focus.nodeId : null
    return (entries ?? []).flatMap((e) => {
      const head = matches(e.title, q) || e.tags.some((t) => matches(t, q))
      const nodes = head ? e.nodes : e.nodes.filter((n) => n.id === editingId || matches(n.content, q))
      return head || nodes.length ? [{ ...e, nodes }] : []
    })
  }, [entries, q, focus])

  // Entries grouped by category, in the categories' order; within a group, in the day's order.
  const categories = useCategories()
  const groups = useMemo(() => {
    const m = new Map<string | null, EntryDTO[]>()
    for (const e of visible) m.set(e.category, [...(m.get(e.category) ?? []), e])
    const order = categoryOrder(categories)
    return [...m].sort(([a], [b]) => order(a) - order(b))
  }, [visible, categories])

  // The entries, in the order shown: the caret moves through their titles and nodes.
  const orderRef = useRef<EntryDTO[]>([])
  orderRef.current = groups.flatMap(([, list]) => list)
  const entriesRef = useRef(entries)
  entriesRef.current = entries

  // Keep the journal cursor's tags current (new entries inherit them).
  useEffect(() => {
    const c = journalStore.get().cursor
    const e = c?.date === date ? entries?.find((x) => x.id === c.entryId) : undefined
    if (e) setCursor({ date, entryId: e.id, category: e.category, project: e.project, tags: e.tags })
  }, [entries, date])

  // Reveal requests: a new entry to type into, or an item to scroll to (from the tags pane / search).
  useEffect(() => {
    if (!reveal || reveal.date !== date || !entries?.some((e) => e.id === reveal.entryId)) return
    requestReveal(null)
    if (reveal.nodeId) setFolded([reveal.entryId], false)
    if (reveal.mode === 'title') focusTo({ kind: 'title', entryId: reveal.entryId, caret: 'end' })
    else if (reveal.mode === 'node' && reveal.nodeId) focusTo({ kind: 'node', nodeId: reveal.nodeId, caret: 'end' })
    else setFlashId(reveal.nodeId ?? reveal.entryId)
  }, [reveal, entries, date, focusTo])

  // Moving the caret into a folded entry's node (arrow keys, Enter in its title) unfolds it.
  useEffect(() => {
    if (focus?.kind !== 'node') return
    const e = entries?.find((x) => x.nodes.some((n) => n.id === focus.nodeId))
    if (e && foldStore.get().folded.includes(e.id)) setFolded([e.id], false)
  }, [focus, entries])

  /** Folds or unfolds entries; folding one that is being edited ends the edit (its draft is saved on unmount). */
  const fold = useCallback(
    (ids: string[], fold: boolean) => {
      if (fold) setFocus((f) => (f?.kind === 'node' && entriesRef.current?.some((e) => ids.includes(e.id) && e.nodes.some((n) => n.id === f.nodeId)) ? null : f))
      setFolded(ids, fold)
    },
    [],
  )
  const ids = entries?.map((e) => e.id) ?? []
  const allFolded = ids.length > 0 && ids.every((id) => foldedIds.includes(id))
  useCommand('journal.toggleFoldAll', () => fold(ids, !allFolded))
  const hasEntries = ids.length > 0
  useEffect(() => {
    dayFoldStore.set(() => ({ allFolded: hasEntries ? allFolded : null }))
    return () => dayFoldStore.set(() => ({ allFolded: null }))
  }, [hasEntries, allFolded])

  // While Shift is held, titles show the fold cursor (Shift+click folds; see Journal.module.css).
  useEffect(() => {
    const root = document.documentElement
    const set = (on: boolean) => (on ? root.setAttribute('data-shift', '') : root.removeAttribute('data-shift'))
    const onKey = (e: KeyboardEvent) => e.key === 'Shift' && set(e.type === 'keydown')
    const onMove = (e: MouseEvent) => set(e.shiftKey)
    const off = () => set(false)
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKey)
    window.addEventListener('mousemove', onMove)
    window.addEventListener('blur', off)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKey)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('blur', off)
      off()
    }
  }, [])

  // Images pasted while nothing is being edited (the canvas focused on this day): a new entry, at the cursor.
  useEffect(() => {
    if (!tabActive) return
    const onPaste = (e: ClipboardEvent) => {
      const el = document.activeElement as HTMLElement | null
      if (el?.closest('input, textarea, [contenteditable]') || prefsStore.get().imageMode || panesStore.get().focus !== 'canvas' || activeJournalDate() !== date) return
      pasteMedia(e, (files) => void pasteAsEntry(files))
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [date, tabActive])

  useEffect(() => {
    if (!flashId) return
    document.querySelector(`[data-reveal="${CSS.escape(flashId)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    const t = setTimeout(() => setFlashId(null), 1800)
    return () => clearTimeout(t)
  }, [flashId])

  const dayApi = useMemo<DayApi>(
    () => ({
      ...actions,
      date,
      focusTo,
      blurNode: (nodeId) => setFocus((f) => (f?.kind === 'node' && f.nodeId === nodeId ? null : f)),
      navigate(from, dir) {
        // A folded entry's nodes are skipped: just its title is a stop.
        const stops: FocusRequest[] = orderRef.current.flatMap((e) => [
          { kind: 'title' as const, entryId: e.id, caret: 'end' as const },
          ...(foldedRef.current.has(e.id) ? [] : e.nodes.map((n) => ({ kind: 'node' as const, nodeId: n.id, caret: 'end' as const }))),
        ])
        const i = stops.findIndex((s) => (from.nodeId ? s.kind === 'node' && s.nodeId === from.nodeId : s.kind === 'title' && s.entryId === from.entryId))
        const next = stops[i + dir]
        if (next) focusTo({ ...next, caret: dir < 0 ? 'end' : 'start' })
      },
      split(node, before, after) {
        actions.updateNode(node.id, { content: before })
        focusTo({ kind: 'node', nodeId: actions.insertNode(node.entryId, node.id, after), caret: 'start' })
      },
      backspaceAtStart(node, draft) {
        const entry = entriesRef.current?.find((e) => e.id === node.entryId)
        if (!entry || node.images.length) return false
        const i = entry.nodes.findIndex((n) => n.id === node.id)
        const prev = entry.nodes[i - 1]
        if (prev) {
          // Merge into the node above, caret at the join.
          const caret = prev.content.length
          actions.updateNode(prev.id, { content: prev.content + draft })
          actions.deleteNode(node.id)
          focusTo({ kind: 'node', nodeId: prev.id, caret })
          return true
        }
        if (!draft && entry.nodes.length > 1) actions.deleteNode(node.id)
        focusTo({ kind: 'title', entryId: entry.id, caret: 'end' })
        return !draft && entry.nodes.length > 1
      },
      touch(entryId) {
        const e = entriesRef.current?.find((x) => x.id === entryId)
        if (e) setCursor({ date, entryId, category: e.category, project: e.project, tags: e.tags })
      },
      toggleFold: (entryId) => fold([entryId], !foldStore.get().folded.includes(entryId)),
    }),
    [actions, date, focusTo, fold],
  )

  const focusFor = (e: EntryDTO) =>
    focus && ((focus.kind === 'title' && focus.entryId === e.id) || (focus.kind === 'node' && e.nodes.some((n) => n.id === focus.nodeId))) ? focus : null

  const isToday = date === today()
  const imageMode = useStore(prefsStore, (s) => s.imageMode)
  // Image mode has no notes; maximized, the notes take the entries' place.
  const noteMax = useStore(prefsStore, (s) => s.noteMax) && !imageMode

  return (
    <DayContext.Provider value={dayApi}>
      <div className={styles.dayShell}>
        <header className={styles.dayHeader}>
          <h1 className={styles.dayTitle}>{formatJournalDate(date)}</h1>
          <div className={styles.dayMeta}>
            {weekday(date)}
            {isToday && ' · today'}
          </div>
        </header>
        {!imageMode && <DayNote date={date} />}
        <div className={styles.dayScroll} hidden={noteMax}>
          <div className={styles.day}>
            {error && <p className={styles.error}>Could not load this day: {error}</p>}

            {imageMode ? (
              <ImageSections groups={groups} empty={!!entries && !q} find={q} />
            ) : (
              <>
                {entries && !entries.length && (
                  <button className={styles.empty} onClick={() => createEntry({ date, tags: [] })}>
                    No entries yet. Click here or press <kbd>Ctrl+N</kbd> / <kbd>Alt+N</kbd> for a new one, or file text from the notes above (<kbd>Ctrl+Shift+E</kbd>).
                  </button>
                )}
                {entries && entries.length > 0 && !visible.length && (
                  <p className={styles.muted}>Nothing on this day matches “{q}”.</p>
                )}

                {/* Each category's entries, uncategorized first; a new entry at the end of a section is filed under it. */}
                {groups.map(([category, list]) => (
                  <section key={category ?? '_uncategorized'} className={styles.group} style={categoryStyle(category)}>
                    {(category || groups.length > 1) && <h2 className={`${styles.categoryHead} ${category ? '' : styles.uncategorized}`}>{category ?? 'uncategorized'}</h2>}
                    {list.map((e) => (
                      <EntryCard key={e.id} entry={e} focus={focusFor(e)} find={q} flashId={flashId} folded={folded.has(e.id)} />
                    ))}
                    {!q && (
                      <button
                        className={styles.newEntry}
                        onClick={() => createEntry({ date, tags: [], afterEntryId: list[list.length - 1]?.id, ...(category && { category }) })}
                        title={category ? `New entry filed under ${category}` : 'New entry'}
                      >
                        + new entry
                      </button>
                    )}
                  </section>
                ))}
              </>
            )}
          </div>
        </div>
      </div>
    </DayContext.Provider>
  )
}

/** Image mode: under each category, the images of its entries; nothing else. */
function ImageSections({ groups, empty, find }: { groups: [string | null, EntryDTO[]][]; empty: boolean; find: string }) {
  const sections = groups.map(([category, list]) => [category, gridItems(list)] as const).filter(([, items]) => items.length)
  if (!sections.length) return empty ? <p className={styles.muted}>No images on this day.</p> : find ? <p className={styles.muted}>No images of entries matching “{find}”.</p> : null
  return sections.map(([category, items]) => (
    <section key={category ?? '_uncategorized'} className={styles.group} style={categoryStyle(category)}>
      <h2 className={`${styles.categoryHead} ${category ? '' : styles.uncategorized}`}>{category ?? 'uncategorized'}</h2>
      <ImageGrid items={items} />
    </section>
  ))
}
