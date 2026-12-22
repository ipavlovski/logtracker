import { EditorState, Transaction, type TransactionSpec } from '@codemirror/state'
import { EditorView, type ViewUpdate } from '@codemirror/view'
import { pasteAsEntry } from '../../actions.ts'
import { api, unwrap } from '../../api.ts'
import { filedRange } from '../../filing.ts'
import { pasteMedia } from '../../media.ts'
import { notify } from '../../state/ui.ts'
import { noteExtensions } from './editor.ts'

// A day's notes being edited. The session outlives the editor on screen: leaving the day (another day, another tab
// of the app) keeps its text, undo history, caret and scroll position for when the day is shown again, and a save
// that was due still goes out.
//
// Saving: the whole text, a moment after the last keystroke, and at once when the editor loses focus, the day is
// left or the window is hidden or closed. Each save says what it was typed on top of: text added elsewhere meanwhile
// (the MCP server appending, an undo putting filed text back) is kept by the server and shows up here where it was
// added. Text that arrives from elsewhere otherwise (an import) replaces what is shown only while nothing typed here
// is waiting to be saved; typed over, it loses, and a notice says so.

export type NoteStatus = 'loading' | 'unloaded' | 'saved' | 'unsaved' | 'saving' | 'failed'

export interface NoteSnapshot {
  status: NoteStatus
  /** Why, when unloaded or failed. */
  error: string
}

const SAVE_MS = 800
const RETRY_MS = 5000
/** Sessions kept for days not on screen. */
const KEEP = 6
/** A request that may outlive the page (keepalive) can't be larger. */
const KEEPALIVE_MAX = 60_000

const put = (date: string, content: string, base: string, keepalive = false) => unwrap(api['day-notes'][':date'].$put({ param: { date }, json: { content, base } }, { init: { keepalive } }))

export class NoteSession {
  private snap: NoteSnapshot = { status: 'loading', error: '' }
  private listeners = new Set<() => void>()
  private view: EditorView | null = null
  private state: EditorState | null = null
  private host: HTMLElement | null = null
  private scrollTop = 0
  /** The text the server has. */
  private saved = ''
  /** Counts the edits made here: a load that started before one is stale. */
  private edits = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private saving: Promise<void> | null = null
  private readonly extensions = noteExtensions({
    onUpdate: (u) => this.onUpdate(u),
    onPaste: (e) => {
      pasteMedia(e, (files) => void pasteAsEntry(files))
      return e.defaultPrevented
    },
    onBlur: () => void this.save(),
  })

  constructor(readonly date: string) {}

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }
  snapshot = () => this.snap

  private set(status: NoteStatus, error = '') {
    if (this.snap.status === status && this.snap.error === error) return
    this.snap = { status, error }
    for (const fn of this.listeners) fn()
  }

  get loaded() {
    return this.state !== null || this.view !== null
  }
  get attached() {
    return this.host !== null
  }
  /** Typed text the server doesn't have yet. */
  get pending() {
    return this.loaded && (this.text() !== this.saved || this.saving !== null)
  }

  text(): string {
    return (this.view?.state ?? this.state)?.doc.toString() ?? ''
  }

  /** Fetches the day's notes: the first time to start editing, later to take changes made elsewhere. */
  async load() {
    const edits = this.edits
    await this.saving
    let content: string
    try {
      content = (await unwrap(api['day-notes'][':date'].$get({ param: { date: this.date } }))).content
    } catch (err) {
      if (!this.loaded) this.set('unloaded', (err as Error).message)
      return
    }
    if (!this.loaded) {
      this.saved = content
      this.state = EditorState.create({ doc: content, selection: { anchor: content.length }, extensions: this.extensions })
      this.set('saved')
      if (this.host) this.mount()
    } else if (edits === this.edits && !this.pending && content !== this.text()) {
      this.saved = content
      this.dispatch({ changes: { from: 0, to: this.text().length, insert: content }, annotations: [Transaction.remote.of(true), Transaction.addToHistory.of(false)] })
    }
  }

  /** Shows the editor in `host` (once the notes are loaded). */
  attach(host: HTMLElement) {
    this.host = host
    if (this.state) this.mount()
  }

  /** Takes the editor off the screen, keeping its state, and saves. */
  detach() {
    if (this.view) {
      this.state = this.view.state
      this.scrollTop = this.view.scrollDOM.scrollTop
      this.view.destroy()
      this.view = null
    }
    this.host = null
    void this.save()
  }

  private mount() {
    const view = new EditorView({ state: this.state!, parent: this.host! })
    this.view = view
    this.state = null
    const top = this.scrollTop
    if (top) requestAnimationFrame(() => (view.scrollDOM.scrollTop = top))
  }

  private dispatch(spec: TransactionSpec) {
    if (this.view) this.view.dispatch(spec)
    else if (this.state) this.state = this.state.update(spec).state
  }

  private onUpdate(u: ViewUpdate) {
    if (!u.docChanged || u.transactions.every((tr) => tr.annotation(Transaction.remote))) return
    this.edits++
    this.set('unsaved')
    this.schedule(SAVE_MS)
  }

  private schedule(ms: number) {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.save(), ms)
  }

  /** Sends the text if the server doesn't have it. Never rejects: a failure shows in the status and is retried. */
  save(): Promise<void> {
    clearTimeout(this.timer)
    this.timer = undefined
    if (!this.loaded) return Promise.resolve()
    if (this.saving) return this.saving.then(() => this.save())
    const text = this.text()
    if (text === this.saved) {
      this.set('saved')
      return Promise.resolve()
    }
    const wasFailed = this.snap.status === 'failed'
    this.set('saving')
    this.saving = put(this.date, text, this.saved)
      .then(
        (r) => {
          this.saved = text
          if (r.added) {
            // What was added elsewhere goes where the server put it, around whatever was typed since.
            const at = r.added.at === 'end' ? this.text().length : 0
            const typedSince = this.text() !== text
            this.dispatch({ changes: { from: at, insert: r.added.text }, annotations: [Transaction.remote.of(true), Transaction.addToHistory.of(false)] })
            // The server has it in the text it was sent: all of it, when nothing was typed meanwhile.
            this.saved = typedSince ? r.content : this.text()
          } else if (r.replaced) notify('The day’s notes were changed elsewhere while you were typing: what you typed here was kept.')
          return null
        },
        (err: Error) => err,
      )
      .then((err) => {
        this.saving = null
        if (err) {
          this.set('failed', err.message)
          if (!wasFailed) notify(`The day's notes could not be saved (${err.message}). Trying again every few seconds.`)
          this.schedule(RETRY_MS)
        } else if (this.text() === this.saved) this.set('saved')
        else {
          this.set('unsaved')
          if (!this.timer) this.schedule(SAVE_MS)
        }
      })
    return this.saving
  }

  /** The window is closing: one last request, which the browser finishes after the page is gone. */
  saveOnExit() {
    const text = this.text()
    if (!this.loaded || text === this.saved) return
    void put(this.date, text, this.saved, new Blob([text]).size * 2 < KEEPALIVE_MAX).catch(() => {})
  }

  focus() {
    this.view?.focus()
  }

  get focused() {
    return !!this.view?.hasFocus
  }

  /** The main selection and the text it is in. */
  selection(): { doc: string; from: number; to: number } | null {
    const state = this.view?.state
    return state ? { doc: state.doc.toString(), from: state.selection.main.from, to: state.selection.main.to } : null
  }

  /** Selects the first occurrence of `text` (any case) and scrolls to it. */
  reveal(text: string) {
    const at = text ? this.text().toLowerCase().indexOf(text.toLowerCase()) : -1
    if (!this.view) return
    if (at >= 0) this.view.dispatch({ selection: { anchor: at, head: at + text.length }, effects: EditorView.scrollIntoView(at, { y: 'center' }) })
    this.view.focus()
  }

  /** Takes filed text out: `text`, which was at [from, to). False when it is no longer in the notes. */
  removeFiled(from: number, to: number, text: string): boolean {
    const doc = this.text()
    if (doc.slice(from, to) !== text) {
      from = doc.indexOf(text)
      if (from < 0) return false
      to = from + text.length
    }
    const range = filedRange(doc, from, to)
    this.dispatch({ changes: range, selection: { anchor: range.from }, userEvent: 'delete.filed' })
    if (!this.view) {
      // No editor to report the change: count it here.
      this.edits++
      this.set('unsaved')
    }
    void this.save()
    return true
  }
}

const sessions = new Map<string, NoteSession>()
let watching = false

/** The session of a day's notes; the most recent ones are kept. */
export function noteSession(date: string): NoteSession {
  if (!watching) {
    watching = true
    window.addEventListener('pagehide', () => sessions.forEach((s) => s.saveOnExit()))
    document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && sessions.forEach((s) => void s.save()))
  }
  const session = sessions.get(date) ?? new NoteSession(date)
  sessions.delete(date)
  sessions.set(date, session)
  for (const [d, s] of sessions) {
    if (sessions.size <= KEEP) break
    if (!s.attached && !s.pending) sessions.delete(d)
  }
  return session
}
