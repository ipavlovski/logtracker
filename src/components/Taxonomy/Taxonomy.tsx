import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import type { ItemKind } from '../../../shared/taxonomy.ts'
import { api, unwrap } from '../../api.ts'
import { CategoryPicker } from '../../logs/components/CategoryPicker/CategoryPicker.tsx'
import { TagInput } from '../../logs/components/TagInput/TagInput.tsx'
import { categoryLabel } from '../../logs/state/categories.ts'
import { changeTags, openTagInLogs, useTagChoices, useTagColor } from '../../state/taxonomy.ts'
import { notify } from '../../state/ui.ts'
import styles from './Taxonomy.module.css'

// Tags and a category on a tab's rows: the cell that shows and edits them (TagCell), the same editor for forms
// (TagsField), a filter (TagFilter) and a read-only label (TagLabel). The tags are the Logs' tags.

const open = (tag: string, o: { newTab: boolean }) => openTagInLogs(tag, o)

/** The editor: tag chips with autocomplete, and the category. */
export function TagsField({ tags, onTags, area, onArea, autoFocus, single, placeholder = 'add tag…' }: { tags: string[]; onTags: (tags: string[]) => void; area?: string | null; onArea?: (area: string | null) => void; autoFocus?: boolean; /** One tag at most. */ single?: boolean; placeholder?: string }) {
  const paths = useTagChoices()
  return (
    <span className={styles.field}>
      {onArea && <CategoryPicker value={area ?? null} onChange={onArea} />}
      <TagInput value={tags} onChange={onTags} paths={paths} autoFocus={autoFocus} single={single} placeholder={placeholder} onOpen={open} />
    </span>
  )
}

/**
 * A row's tags (and category), as coloured chips; a click opens the editor beside them. Untagged, it shows a faint
 * "+ tag", in tables only while the row is hovered. Changes are saved as they are made.
 */
export function TagCell({ kind, id, tags, area, onChanged, always, max = 2, keep = [] }: { kind: ItemKind; id: string | number; tags: string[]; area: string | null; onChanged?: () => void; /** Show "+ tag" without hovering. */ always?: boolean; max?: number; /** Tags the row has that are shown elsewhere (a transaction's category): kept as they are. */ keep?: string[] }) {
  const save = (next: { tags: string[]; area: string | null }) => changeTags({ kind, ids: [id], set: [...next.tags, ...keep], area: next.area }, `tags:${kind}`).then(onChanged)
  return <Chips tags={tags} area={area} onSave={save} always={always} max={max} withArea />
}

/** The same for an entry of the Logs shown in another tab: its own tags and category change. */
export function EntryTagCell({ id, tags, area, onChanged }: { id: string; tags: string[]; area: string | null; onChanged: () => void }) {
  const save = (next: { tags: string[]; area: string | null }) => unwrap(api.logs.entries[':id'].$patch({ param: { id }, json: { tags: next.tags, category: next.area } })).then(onChanged)
  return <Chips tags={tags} area={area} onSave={save} always max={2} withArea />
}

/** One tag, picked the same way (a slot of computer time has one): `onChange` gets the tag, or null. */
export function TagPick({ value, onChange, always }: { value: string | null; onChange: (tag: string | null) => Promise<unknown> | void; always?: boolean }) {
  return <Chips tags={value ? [value] : []} area={null} onSave={(next) => Promise.resolve(onChange(next.tags.at(-1) ?? null))} always={always} max={1} single />
}

function Chips({ tags, area, onSave, always, max, single, withArea }: { tags: string[]; area: string | null; onSave: (next: { tags: string[]; area: string | null }) => Promise<unknown>; always?: boolean; max: number; single?: boolean; withArea?: boolean }) {
  const color = useTagColor()
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  // What the editor shows: the row's, until a change is on its way.
  const [draft, setDraft] = useState<{ tags: string[]; area: string | null } | null>(null)
  const tagsKey = tags.join('\n')
  useEffect(() => setDraft(null), [tagsKey, area])
  const shown = draft ?? { tags, area }

  useEffect(() => {
    if (!at) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (!panel.current?.contains(t) && !button.current?.contains(t)) setAt(null)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), setAt(null), button.current?.focus())
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey, true)
    window.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey, true)
      window.removeEventListener('scroll', close, true)
    }
    function close(e: Event) {
      if (!panel.current?.contains(e.target as Node)) setAt(null)
    }
  }, [at])

  // Kept inside the window.
  useLayoutEffect(() => {
    const el = panel.current
    if (!el || !at) return
    const r = el.getBoundingClientRect()
    const left = Math.max(8, Math.min(at.left, window.innerWidth - r.width - 8))
    const top = at.top + r.height > window.innerHeight - 8 ? Math.max(8, at.top - r.height - 28) : at.top
    if (left !== at.left || top !== at.top) setAt({ left, top })
  }, [at])

  const save = (next: { tags: string[]; area: string | null }) => {
    setDraft(next)
    // One tag: picked, and done.
    if (single) setAt(null)
    onSave(next).catch((err: Error) => {
      setDraft(null)
      notify(err.message)
    })
  }

  const more = shown.tags.length - max
  return (
    <>
      <button
        ref={button}
        className={`${styles.cell} ${shown.tags.length || shown.area ? '' : always ? styles.unsetShown : styles.unset}`}
        onClick={(e) => {
          e.stopPropagation()
          const r = e.currentTarget.getBoundingClientRect()
          setAt(at ? null : { left: r.left, top: r.bottom + 4 })
        }}
        title={shown.tags.length || shown.area ? `${[shown.area && categoryLabel(shown.area), ...shown.tags].filter(Boolean).join(', ')} (click to change)` : withArea ? 'Tag it, or file it under a category' : 'Tag it'}
        aria-haspopup="dialog"
        aria-expanded={!!at}
      >
        {shown.area && <span className={styles.area}>{categoryLabel(shown.area)}</span>}
        {shown.tags.slice(0, max).map((t) => (
          <span key={t} className={styles.tag} style={{ '--c': color(t) } as CSSProperties}>
            <i />
            {t}
          </span>
        ))}
        {more > 0 && <span className={styles.more}>+{more}</span>}
        {!shown.tags.length && !shown.area && '+ tag'}
      </button>
      {at &&
        createPortal(
          <div ref={panel} className={styles.panel} style={{ left: at.left, top: at.top }} role="dialog" aria-label={withArea ? 'Tags and category' : 'Tag'} onClick={(e) => e.stopPropagation()}>
            <TagsField autoFocus single={single} tags={shown.tags} onTags={(t) => save({ ...shown, tags: t })} area={shown.area} onArea={withArea ? (a) => save({ ...shown, area: a }) : undefined} />
          </div>,
          document.body,
        )}
    </>
  )
}

/** A tag's colour dot and name, read-only (headings, legends). */
export function TagLabel({ tag, none = 'Untagged' }: { tag: string | null; none?: string }) {
  const color = useTagColor()
  return (
    <span className={styles.label} style={{ '--c': color(tag) } as CSSProperties}>
      <i />
      {tag ?? none}
    </span>
  )
}

/** Picks one tag from a list (a form's select, a filter): `choices` are tag paths. */
export function TagSelect({ value, onChange, choices, none = 'All tags', withUntagged, label = 'Tag', className }: { value: string; onChange: (tag: string) => void; choices: string[]; none?: string; /** Offer "Untagged" (value 'none'). */ withUntagged?: boolean; label?: string; className?: string }) {
  const color = useTagColor()
  const list = value && value !== 'none' && !choices.includes(value) ? [...choices, value].sort() : choices
  return (
    <select className={`${styles.select} ${className ?? ''}`} style={{ '--c': value && value !== 'none' ? color(value) : 'var(--text-faint)' } as CSSProperties} value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      <option value="">{none}</option>
      {withUntagged && <option value="none">Untagged</option>}
      {list.map((t) => (
        <option key={t} value={t}>
          {t}
        </option>
      ))}
    </select>
  )
}
