import { useEffect, useMemo, useRef, useState } from 'react'
import type { ItemKind } from '../../../shared/taxonomy.ts'
import { changeTags } from '../../state/taxonomy.ts'
import { inform, notify } from '../../state/ui.ts'
import { TagsField } from './Taxonomy.tsx'
import styles from './Taxonomy.module.css'

// Tagging several rows of a table at once: a checkbox per row (SelectCell; Shift+click takes the rows between), one
// in the header for everything listed (SelectAll), and, once something is picked, a bar that adds tags to the picked
// rows, takes tags off them or files them under a category (BulkTags). "Everything that matches a filter" is the
// header's checkbox after filtering.

type Id = string | number

export interface Selection<T extends Id = Id> {
  /** The picked rows that are still listed, in the list's order. */
  ids: T[]
  /** How many rows are listed. */
  total: number
  has: (id: T) => boolean
  toggle: (id: T, range?: boolean) => void
  all: () => void
  clear: () => void
}

/** Which of the listed rows are picked. Rows that leave the list (a filter, another day) leave the selection. */
export function useSelection<T extends Id>(shown: T[]): Selection<T> {
  const [picked, setPicked] = useState<ReadonlySet<T>>(new Set())
  // Where a Shift+click's range starts: the row last clicked.
  const last = useRef<T | null>(null)
  return useMemo(() => {
    const ids = picked.size ? shown.filter((id) => picked.has(id)) : []
    return {
      ids,
      total: shown.length,
      has: (id) => picked.has(id),
      toggle: (id, range) => {
        const from = range && last.current !== null ? shown.indexOf(last.current) : -1
        const to = shown.indexOf(id)
        const next = new Set(ids)
        if (from >= 0 && to >= 0) for (const x of shown.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(x)
        else if (next.has(id)) next.delete(id)
        else next.add(id)
        last.current = id
        setPicked(next)
      },
      all: () => setPicked(new Set(shown)),
      clear: () => setPicked(new Set()),
    }
  }, [picked, shown])
}

/** A row's checkbox, in a cell of its own: faint until the row is pointed at or something is picked. */
export function SelectCell<T extends Id>({ sel, id }: { sel: Selection<T>; id: T }) {
  return (
    <td className={`${styles.pick} ${sel.ids.length ? styles.picking : ''}`}>
      <input type="checkbox" checked={sel.has(id)} onChange={() => {}} onClick={(e) => sel.toggle(id, e.shiftKey)} aria-label="Select this row" title="Select (Shift+click: the rows between)" />
    </td>
  )
}

/** The header's checkbox: everything listed, or nothing. */
export function SelectAll<T extends Id>({ sel }: { sel: Selection<T> }) {
  const box = useRef<HTMLInputElement>(null)
  const some = sel.ids.length > 0 && sel.ids.length < sel.total
  useEffect(() => {
    if (box.current) box.current.indeterminate = some
  }, [some])
  return (
    <th className={`${styles.pick} ${styles.picking}`}>
      <input ref={box} type="checkbox" checked={sel.total > 0 && sel.ids.length === sel.total} onChange={() => (sel.ids.length ? sel.clear() : sel.all())} aria-label="Select everything listed" title={`Select all ${sel.total.toLocaleString()} listed, to tag them together`} />
    </th>
  )
}

/** Shown while rows are picked: tags to add to them or take off them, and a category to file them under. */
export function BulkTags<T extends Id>({ kind, sel, onChanged }: { kind: ItemKind; sel: Selection<T>; onChanged?: () => void }) {
  const [tags, setTags] = useState<string[]>([])
  const [area, setArea] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const n = sel.ids.length
  if (!n) return null
  const apply = (how: 'add' | 'remove') => {
    setBusy(true)
    changeTags({ kind, ids: sel.ids, [how]: tags, ...(area && { area: how === 'add' ? area : null }) }, `tags:${kind}`)
      .then(
        () => {
          const what = [tags.length ? `${tags.length === 1 ? tags[0] : `${tags.length} tags`}` : '', area ? `category ${area}` : ''].filter(Boolean).join(' and ')
          inform(how === 'add' ? `${what} on ${n.toLocaleString()} row${n === 1 ? '' : 's'}` : `${what} off ${n.toLocaleString()} row${n === 1 ? '' : 's'}`)
          setTags([])
          setArea(null)
          sel.clear()
          onChanged?.()
        },
        (err: Error) => notify(err.message),
      )
      .finally(() => setBusy(false))
  }
  const nothing = !tags.length && !area
  return (
    <div className={styles.bulk} role="toolbar" aria-label="Tag the selected rows">
      <b>{n.toLocaleString()} selected</b>
      {n < sel.total && <button onClick={sel.all}>all {sel.total.toLocaleString()}</button>}
      <TagsField tags={tags} onTags={setTags} area={area} onArea={setArea} placeholder="tags for them…" />
      <button onClick={() => apply('add')} disabled={busy || nothing} title="Add these tags (and the category) to every selected row; the tags they have stay">
        Add
      </button>
      <button onClick={() => apply('remove')} disabled={busy || nothing} title="Take these tags (and the category) off every selected row">
        Remove
      </button>
      <button onClick={sel.clear}>Cancel</button>
    </div>
  )
}
