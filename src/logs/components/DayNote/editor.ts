import { copyLineDown, defaultKeymap, history, historyKeymap, indentWithTab, moveLineDown, moveLineUp, selectLine } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { HighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import { EditorState, type Extension } from '@codemirror/state'
import { drawSelection, dropCursor, EditorView, highlightActiveLine, keymap, placeholder, rectangularSelection, type ViewUpdate } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'
import { runCommand } from '../../state/commands.ts'
import { wrapIndent } from './wrapIndent.ts'

// The day's notes editor (CodeMirror 6): plain markdown text as in a code editor. Multiple cursors, Ctrl+D, moving
// and duplicating lines, find and replace (Ctrl+F while typing in it), undo history, lists that continue on Enter.

/** The editor's keys the Logs tab or the app uses for something else (shortcuts.ts, App.tsx): left to them. */
const TAKEN = new Set(['Mod-[', 'Mod-]', 'Mod-/', 'Mod-i', 'Ctrl-m', 'Shift-Mod-k'])

const KEYS = keymap.of([
  // As in Sublime Text.
  { key: 'Mod-Shift-ArrowUp', run: moveLineUp },
  { key: 'Mod-Shift-ArrowDown', run: moveLineDown },
  { key: 'Mod-Shift-d', run: copyLineDown },
  { key: 'Mod-l', run: selectLine },
  // With text selected: file it as an entry (as Ctrl+Shift+E). Without, the editor's own (a new line below).
  { key: 'Mod-Enter', run: (view) => !view.state.selection.main.empty && (runCommand('note.file'), true) },
  indentWithTab,
  ...searchKeymap,
  ...historyKeymap,
  ...defaultKeymap.filter((b) => !b.key || !TAKEN.has(b.key)),
])

// Colours come from the app's theme (styles/global.css), so the editor follows dark and light.
const THEME = EditorView.theme({
  '&': { height: '100%', fontSize: '13px', color: 'var(--text)', backgroundColor: 'transparent' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.6', overflow: 'auto' },
  '.cm-content': { padding: '10px 0', caretColor: 'var(--accent)' },
  '.cm-line': { padding: '0 14px' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
  '.cm-selectionBackground': { backgroundColor: 'color-mix(in srgb, var(--text-muted) 22%, transparent)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': { backgroundColor: 'color-mix(in srgb, var(--accent) 30%, transparent)' },
  '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--text) 4%, transparent)' },
  '.cm-selectionMatch': { backgroundColor: 'color-mix(in srgb, var(--accent) 14%, transparent)' },
  '.cm-searchMatch': { backgroundColor: 'var(--mark)', outline: 'none' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'color-mix(in srgb, var(--accent) 45%, transparent)' },
  '.cm-placeholder': { color: 'var(--text-faint)' },
  // Find and replace, under the text.
  '.cm-panels': { backgroundColor: 'var(--bg-2)', color: 'var(--text-muted)', fontSize: '12px' },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--border)' },
  '.cm-panel.cm-search': { padding: '6px 28px 6px 10px' },
  '.cm-panel.cm-search label': { fontSize: '11.5px' },
  '.cm-panel.cm-search [name=close]': { color: 'var(--text-muted)', fontSize: '16px', cursor: 'pointer' },
  '.cm-textfield': { backgroundColor: 'var(--bg)', border: '1px solid var(--border)', borderRadius: '4px', color: 'var(--text)', fontSize: '12px' },
  '.cm-textfield:focus': { outline: 'none', borderColor: 'var(--accent)' },
  '.cm-button': { backgroundImage: 'none', backgroundColor: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '4px', color: 'var(--text)', fontSize: '11.5px' },
  '.cm-button:hover': { borderColor: 'var(--accent)' },
})

// Quiet on purpose: the notes are text first. Headings and links stand out; the markup's own characters step back.
const HIGHLIGHT = HighlightStyle.define([
  { tag: t.heading, color: 'var(--date)', fontWeight: '500' },
  { tag: t.strong, fontWeight: '500' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: [t.link, t.url], color: 'var(--accent)' },
  { tag: [t.processingInstruction, t.contentSeparator, t.quote], color: 'var(--text-muted)' },
])

export interface NoteEditorHooks {
  /** After every transaction. */
  onUpdate(update: ViewUpdate): void
  /** A paste; true when it was handled (media became an entry). */
  onPaste(e: ClipboardEvent): boolean
  onBlur(): void
}

export function noteExtensions(hooks: NoteEditorHooks): Extension[] {
  return [
    KEYS,
    history(),
    drawSelection(),
    dropCursor(),
    rectangularSelection(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    search(),
    EditorState.allowMultipleSelections.of(true),
    EditorState.tabSize.of(2),
    indentUnit.of('  '),
    EditorView.lineWrapping,
    wrapIndent,
    markdown({ base: markdownLanguage, completeHTMLTags: false }),
    syntaxHighlighting(HIGHLIGHT),
    placeholder('Write here. Select text and press Ctrl+Shift+E to file it as an entry.'),
    THEME,
    EditorView.updateListener.of((u) => hooks.onUpdate(u)),
    EditorView.domEventHandlers({ paste: (e) => hooks.onPaste(e), blur: () => hooks.onBlur() }),
  ]
}
