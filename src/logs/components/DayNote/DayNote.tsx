import { useEffect, useMemo, useRef, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from 'react'
import { today } from '../../../../shared/dates.ts'
import { paragraphAt, splitFiled, trimRange } from '../../filing.ts'
import { formatCombo } from '../../shortcuts.ts'
import { useRevision } from '../../state/bus.ts'
import { useCommand } from '../../state/commands.ts'
import { journalStore, requestNoteReveal } from '../../state/journal.ts'
import { panesStore } from '../../state/panes.ts'
import { useStore } from '../../../state/store.ts'
import { NOTE_HEIGHT, notify, openNewEntry, prefsStore, setPref } from '../../state/ui.ts'
import { noteSession, type NoteStatus } from './session.ts'
import styles from './DayNote.module.css'

// A day's raw notes: a text editor above the day's entries, for writing everything down as it comes. What is worth
// keeping in order is filed: the selected text becomes an entry (title, category, project, tags) and leaves the notes.

const MIN_HEIGHT = 120
/** Left for the entries under the editor. */
const ENTRIES_MIN = 140

const STATUS: Record<NoteStatus, string> = {
  loading: 'Loading…',
  unloaded: 'Could not load',
  saved: 'Saved',
  unsaved: 'Not saved yet',
  saving: 'Saving…',
  failed: 'Not saved',
}

/** What the last filing of a day was filed under: the next one starts from it. */
let lastFiled: { date: string; category: string | null; project: string | null; tags: string[] } | null = null

export function DayNote({ date }: { date: string }) {
  const session = useMemo(() => noteSession(date), [date])
  const host = useRef<HTMLDivElement>(null)
  const root = useRef<HTMLElement>(null)
  const { status, error } = useSyncExternalStore(session.subscribe, session.snapshot)
  const rev = useRevision()
  const height = useStore(prefsStore, (s) => s.noteHeight)
  const max = useStore(prefsStore, (s) => s.noteMax)
  const reveal = useStore(journalStore, (s) => s.noteReveal)
  const ready = status !== 'loading' && status !== 'unloaded'

  useEffect(() => {
    session.attach(host.current!)
    return () => session.detach()
  }, [session])

  // On opening, and whenever something changed elsewhere (the MCP server or an import wrote to the notes).
  useEffect(() => void session.load(), [session, rev])

  // Today opens ready to type, unless the day was opened to show something else or the caret is somewhere already.
  const greeted = useRef(false)
  useEffect(() => {
    if (!ready || greeted.current) return
    greeted.current = true
    const { reveal: entryReveal, noteReveal } = journalStore.get()
    if (date === today() && panesStore.get().focus === 'canvas' && !entryReveal && !noteReveal && document.activeElement === document.body) session.focus()
  }, [ready, date, session])

  // A search result in these notes.
  useEffect(() => {
    if (!ready || reveal?.date !== date) return
    requestNoteReveal(null)
    session.reveal(reveal.text)
  }, [ready, reveal, date, session])

  const file = () => {
    const sel = session.selection()
    if (!sel) return
    const range = sel.from === sel.to ? paragraphAt(sel.doc, sel.from) : trimRange(sel.doc, sel.from, sel.to)
    const text = range ? sel.doc.slice(range.from, range.to) : ''
    if (!range || !text.trim()) return notify('Nothing to file: select text in the notes, or put the caret in a paragraph.')
    const last = lastFiled?.date === date ? lastFiled : null
    openNewEntry({
      date,
      category: last?.category ?? null,
      project: last?.project ?? null,
      tags: last?.tags ?? [],
      ...splitFiled(text),
      filing: true,
      filed: { date, text },
      onCreated: (made) => {
        lastFiled = { date, ...made }
        if (!session.removeFiled(range.from, range.to, text)) notify('The entry was made, but its text is no longer in the notes as it was: take it out by hand.')
        session.focus()
      },
    })
  }
  useCommand('note.file', file)
  useCommand('note.focus', () => session.focus())

  const resize = (e: ReactPointerEvent) => {
    e.preventDefault()
    const el = root.current!
    const startY = e.clientY
    const startH = el.offsetHeight
    const limit = Math.max(MIN_HEIGHT, el.parentElement!.clientHeight - ENTRIES_MIN)
    const move = (ev: PointerEvent) => setPref('noteHeight', Math.round(Math.min(limit, Math.max(MIN_HEIGHT, startH + ev.clientY - startY))))
    const up = () => {
      window.removeEventListener('pointermove', move)
      document.body.style.cursor = ''
    }
    document.body.style.cursor = 'row-resize'
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up, { once: true })
  }

  const waiting = status === 'unsaved' || status === 'saving'
  return (
    <section ref={root} className={`${styles.note} ${max ? styles.max : ''}`} style={max ? undefined : { height }} aria-label="The day's notes">
      <div className={styles.column}>
        <div className={styles.bar}>
          <span className={styles.label}>Notes</span>
          <span className={`${styles.status} ${waiting ? styles.waiting : ''} ${status === 'failed' || status === 'unloaded' ? styles.failed : ''}`} title={error ? `${STATUS[status]}: ${error}` : STATUS[status]}>
            <i />
            {(status === 'failed' || status === 'unloaded' || status === 'loading') && STATUS[status]}
          </span>
          {status === 'unloaded' && <button onClick={() => void session.load()}>Try again</button>}
          <span className={styles.gap} />
          <button onMouseDown={(e) => e.preventDefault()} onClick={file} disabled={!ready} title={`File the selected text, or the paragraph at the caret, as an entry: it leaves the notes (${formatCombo('mod+shift+e')})`}>
            File as entry
          </button>
          <button
            className={styles.iconButton}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setPref('noteMax', !max)}
            aria-pressed={max}
            title={`${max ? 'Show the entries again' : 'Fill the pane with the notes'} (${formatCombo('mod+m')})`}
            aria-label={max ? 'Restore the notes' : 'Maximize the notes'}
          >
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              {max ? <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" /> : <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />}
            </svg>
          </button>
        </div>
        <div className={styles.editor} ref={host} />
      </div>
      {!max && <div className={styles.handle} role="separator" aria-orientation="horizontal" title="Drag to resize; double-click to reset" onPointerDown={resize} onDoubleClick={() => setPref('noteHeight', NOTE_HEIGHT)} />}
    </section>
  )
}
