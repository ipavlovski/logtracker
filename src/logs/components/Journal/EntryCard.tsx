import { memo, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import type { EntryDTO } from '../../../../shared/logs/types.ts'
import { taskWord } from '../../../../shared/tasks.ts'
import { AutoTextarea } from '../AutoTextarea/AutoTextarea.tsx'
import { CategoryPicker } from '../CategoryPicker/CategoryPicker.tsx'
import { ProjectInput } from '../ProjectInput/ProjectInput.tsx'
import { SourceLine, SourceTitle } from '../Source/Source.tsx'
import { TagInput } from '../TagInput/TagInput.tsx'
import { markTitle } from '../TaskTitle/TaskTitle.tsx'
import { useDayApi, type FocusTarget } from './dayContext.ts'
import { AUTOSAVE_MS, NodeBlock } from './NodeBlock.tsx'
import styles from './Journal.module.css'

interface Props {
  entry: EntryDTO
  focus: FocusTarget | null
  find: string
  flashId: string | null
  /** Only the title and tags show. */
  folded: boolean
}

/** Shift+click on a title folds or unfolds its entry. On mousedown, so the title doesn't start editing first. */
function foldOnShiftClick(e: MouseEvent, toggle: () => void) {
  if (!e.shiftKey) return
  e.preventDefault()
  toggle()
}

export const EntryCard = memo(function EntryCard({ entry, focus, find, flashId, folded }: Props) {
  const day = useDayApi()
  const titleFocus = focus?.kind === 'title' && focus.entryId === entry.id ? focus : null
  const isEmpty = !entry.title && !entry.tags.length && !entry.category && !entry.project && entry.nodes.every((n) => !n.content && !n.images.length)
  const toggleFold = () => day.toggleFold(entry.id)

  return (
    <article
      className={`${styles.entry} ${entry.archived ? styles.archived : ''} ${flashId === entry.id ? styles.flash : ''} ${folded ? styles.folded : ''}`}
      data-reveal={entry.id}
    >
      <header className={styles.entryHead}>
        <div className={styles.entryHeadMain}>
          <div className={styles.titleRow}>
            <EntryTitle entry={entry} focus={titleFocus} find={find} isEmpty={isEmpty} toggleFold={toggleFold} />
          </div>
          {entry.source && <SourceLine source={entry.source} createdAt={entry.createdAt} />}
          <div className={styles.entryMeta}>
            <CategoryPicker className={styles.metaFixed} value={entry.category} onChange={(category) => day.updateEntry(entry.id, { category })} />
            <ProjectInput value={entry.project} onChange={(project) => day.updateEntry(entry.id, { project })} onFocus={() => day.touch(entry.id)} />
            <TagInput
              className={styles.entryTags}
              value={entry.tags}
              onChange={(tags) => day.updateEntry(entry.id, { tags })}
              onFocus={() => day.touch(entry.id)}
            />
          </div>
        </div>
        <div className={styles.rowActions}>
          <button title={entry.archived ? 'Unarchive entry' : 'Archive entry'} onClick={() => day.updateEntry(entry.id, { archived: !entry.archived })}>
            {entry.archived ? '↺' : '▣'}
          </button>
          <button
            title="Delete entry"
            onClick={() =>
              day.deleteEntry(entry.id)
            }
          >
            ×
          </button>
        </div>
      </header>
      {folded ? (
        <button className={styles.foldedHint} onClick={toggleFold} title="Unfold (or Shift+click the title)">
          <i className={styles.chevron} />
          {entry.nodes.length} {entry.nodes.length === 1 ? 'node' : 'nodes'}
        </button>
      ) : (
        <div className={styles.nodes}>
          {entry.nodes.map((n) => (
            <NodeBlock key={n.id} node={n} editing={focus?.kind === 'node' && focus.nodeId === n.id ? focus : null} find={find} flash={flashId === n.id} />
          ))}
          <button
            className={styles.addNode}
            title="Add a node"
            onClick={() => day.focusTo({ kind: 'node', nodeId: day.insertNode(entry.id, entry.nodes.at(-1)?.id ?? null, ''), caret: 'start' })}
          >
            +
          </button>
        </div>
      )}
    </article>
  )
})

function EntryTitle({
  entry,
  focus,
  find,
  isEmpty,
  toggleFold,
}: {
  entry: EntryDTO
  focus: Extract<FocusTarget, { kind: 'title' }> | null
  find: string
  isEmpty: boolean
  toggleFold: () => void
}) {
  const day = useDayApi()
  const [draft, setDraft] = useState(entry.title)
  const [editing, setEditing] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (!editing) setDraft(entry.title)
  }, [entry.title, editing])

  useLayoutEffect(() => {
    if (!focus) return
    setEditing(true)
  }, [focus])

  useLayoutEffect(() => {
    const el = ref.current
    if (!editing || !el || !focus) return
    el.focus()
    const pos = focus.caret === 'start' ? 0 : el.value.length
    el.setSelectionRange(pos, pos)
  }, [editing, focus])

  const join = useRef(`title:${entry.id}:${Date.now()}`)
  const commit = () => {
    const title = draft.replace(/\s*\n\s*/g, ' ').trim()
    if (title !== entry.title) day.updateEntry(entry.id, { title }, join.current)
  }
  // Saved a moment after the typing pauses too, not only when the title is left.
  useEffect(() => {
    if (!editing) return void (join.current = `title:${entry.id}:${Date.now()}`)
    const t = setTimeout(commit, AUTOSAVE_MS)
    return () => clearTimeout(t)
  }, [draft, editing]) // eslint-disable-line react-hooks/exhaustive-deps

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget
    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault()
      commit()
      const first = entry.nodes[0]
      day.focusTo({ kind: 'node', nodeId: first ? first.id : day.insertNode(entry.id, null, ''), caret: 'start' })
    } else if (e.key === 'ArrowDown' && el.selectionStart === el.value.length) {
      e.preventDefault()
      day.navigate({ entryId: entry.id }, 1)
    } else if (e.key === 'ArrowUp' && el.selectionStart === 0) {
      e.preventDefault()
      day.navigate({ entryId: entry.id }, -1)
    } else if (e.key === 'Backspace' && !draft && isEmpty) {
      // Backspace in an empty, untagged entry removes it.
      e.preventDefault()
      day.navigate({ entryId: entry.id }, -1)
      day.deleteEntry(entry.id)
    } else if (e.key === 'Escape') {
      el.blur()
    }
  }

  if (!editing)
    return (
      <div
        className={`${styles.title} ${entry.title || entry.source ? '' : styles.placeholder} ${entry.done && taskWord(entry.title) !== 'DONE' ? styles.ticked : ''}`}
        title={entry.done ? `${entry.title}\nDone (ticked in the Tasks tab)` : entry.title || undefined}
        tabIndex={0}
        onMouseDown={(e) => foldOnShiftClick(e, toggleFold)}
        onClick={(e) => !e.shiftKey && day.focusTo({ kind: 'title', entryId: entry.id, caret: 'end' })}
        onFocus={() => setEditing(true)}
      >
        {entry.source ? (
          // A captured page's title links to it; a click beside it edits the title.
          <SourceTitle source={entry.source}>{entry.title ? markTitle(entry.title, find) : entry.source.url}</SourceTitle>
        ) : entry.title ? (
          markTitle(entry.title, find)
        ) : (
          'Untitled entry'
        )}
      </div>
    )

  return (
    <AutoTextarea
      ref={ref}
      className={`${styles.title} ${styles.titleInput}`}
      value={draft}
      placeholder="Untitled entry"
      // One line, as the title shows: a long one scrolls sideways while it is edited.
      wrap="off"
      spellCheck={false}
      autoFocus={!focus}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={onKeyDown}
      onFocus={() => day.touch(entry.id)}
      onBlur={() => {
        commit()
        setEditing(false)
      }}
    />
  )
}
