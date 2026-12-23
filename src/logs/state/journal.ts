import { createStore } from '../../state/store.ts'

// Where the journal "cursor" is (last focused entry), used to inherit the category, project and tags for new entries,
// and pending requests to reveal an entry/node, or text in the day's notes, once its day has loaded.

export interface Cursor {
  date: string
  entryId: string
  category: string | null
  project: string | null
  tags: string[]
}

export interface Reveal {
  date: string
  entryId: string
  nodeId?: string
  /** title/node: put the caret there; flash: scroll to and highlight. */
  mode: 'title' | 'node' | 'flash'
}

/** Text to select in a day's notes once they are shown (a search result). */
export interface NoteReveal {
  date: string
  text: string
}

export const journalStore = createStore<{ cursor: Cursor | null; reveal: Reveal | null; noteReveal: NoteReveal | null }>({ cursor: null, reveal: null, noteReveal: null })

export function setCursor(cursor: Cursor | null) {
  journalStore.set((s) =>
    s.cursor?.entryId === cursor?.entryId && s.cursor?.tags.join() === cursor?.tags.join() && s.cursor?.category === cursor?.category && s.cursor?.project === cursor?.project && s.cursor?.date === cursor?.date ? s : { ...s, cursor },
  )
}

export function requestReveal(reveal: Reveal | null) {
  journalStore.set((s) => ({ ...s, reveal }))
}

export function requestNoteReveal(noteReveal: NoteReveal | null) {
  journalStore.set((s) => ({ ...s, noteReveal }))
}
