import { newEntryAtCursor, newEntryWithDialog } from './actions.ts'
import { runCommand } from './state/commands.ts'
import { closeAllTabs, closeTab, cycleTab, focusPane, goHistory, journalActiveOf, openLoc, panesStore, PRIMARY, stepDay, togglePane, type PaneId } from './state/panes.ts'
import { openFind, openSpotlight, prefsStore, setPref, toggleAppKeys, toggleHelp, toggleImageMode } from './state/ui.ts'

// Single source for keyboard shortcuts: drives both the global handler and the help overlay.
// Browsers reserve ctrl+w / ctrl+n / ctrl+t / ctrl+1… and friends, so the web build also binds alt+ variants;
// the electron build gets the ctrl+ ones.

export interface Binding {
  keys: string[]
  label: string
  group: 'Search' | 'Navigation' | 'Journal' | 'Tags' | 'General'
  run: (pane: PaneId) => void
  /** Only when this pane has focus. */
  pane?: PaneId
  /** Also fires while typing in an input. */
  inInputs?: boolean
  /** Only while this holds (e.g. the journal tab is active). */
  when?: () => boolean
  /** Listed under this section in Settings (bindings scoped to a pane are listed there anyway). */
  about?: PaneId | 'journal'
}

/** Moves keyboard focus out of an editor in another pane, so typing doesn't carry on there. */
function leaveOtherPanes(pane: PaneId) {
  const el = document.activeElement
  if (panesStore.get().focus === pane && el instanceof HTMLElement && !el.closest(`[data-pane="${pane}"]`)) el.blur()
}

const focusOn = (pane: PaneId) => () => {
  focusPane(pane, prefsStore.get().openHiddenPane)
  leaveOtherPanes(pane)
}

const toggle = (pane: PaneId) => () => {
  togglePane(pane)
  leaveOtherPanes(pane)
}

const onJournal = () => journalActiveOf(panesStore.get())

export const BINDINGS: Binding[] = [
  { keys: ['mod+f'], label: 'Search within pane', group: 'Search', run: (p) => openFind(p), inInputs: true },
  { keys: ['mod+shift+k'], label: 'Search everything: text, projects and tags', group: 'Search', run: () => openSpotlight('all'), inInputs: true },
  { keys: ['mod+shift+f'], label: 'Search the text of entries and notes', group: 'Search', run: () => openSpotlight('search'), inInputs: true },
  { keys: ['mod+k'], label: 'Search tags', group: 'Search', run: () => openSpotlight('tags'), inInputs: true },
  { keys: ['mod+p'], label: 'Search projects', group: 'Search', run: () => openSpotlight('projects'), inInputs: true },
  { keys: ['mod+w', 'alt+w'], label: 'Close tab', group: 'Navigation', run: (p) => closeTab(p), inInputs: true },
  { keys: ['mod+shift+w', 'alt+shift+w'], label: 'Close all tabs', group: 'Navigation', run: (p) => closeAllTabs(p), inInputs: true },
  { keys: ['mod+shift+tab'], label: 'Previous tab', group: 'Navigation', run: (p) => cycleTab(p, -1), inInputs: true },
  { keys: ['mod+tab'], label: 'Next tab', group: 'Navigation', run: (p) => cycleTab(p, 1), inInputs: true },
  { keys: ['alt+1'], label: 'Focus canvas pane', group: 'Navigation', run: focusOn('canvas'), inInputs: true, about: 'canvas' },
  { keys: ['alt+2'], label: 'Focus tags pane', group: 'Navigation', run: focusOn('tags'), inInputs: true, about: 'tags' },
  { keys: ['mod+t', 'alt+t'], label: 'Show / hide tags pane', group: 'Navigation', run: toggle('tags'), inInputs: true, about: 'tags' },
  { keys: ['mod+h'], label: 'Home tab (Today / the tags pane’s preview)', group: 'Navigation', run: (p) => openLoc(p, PRIMARY[p]), inInputs: true },
  // The canvas steps through the days opened (the day tab registers canvas.back/forward); the tags pane through a type
  // view's own history (the view registers tags.back/forward), else through the queries it showed.
  { keys: ['alt+arrowleft'], label: 'Back', group: 'Navigation', run: (p) => (p === 'canvas' ? runCommand('canvas.back') : runCommand('tags.back') || goHistory(p, -1)) },
  { keys: ['alt+arrowright'], label: 'Forward', group: 'Navigation', run: (p) => (p === 'canvas' ? runCommand('canvas.forward') : runCommand('tags.forward') || goHistory(p, 1)) },
  { keys: ['mod+n', 'alt+n'], label: 'New entry at cursor', group: 'Journal', run: () => newEntryAtCursor(), inInputs: true, about: 'journal' },
  { keys: ['mod+shift+n', 'alt+shift+n'], label: 'New entry…', group: 'Journal', run: () => newEntryWithDialog(), inInputs: true, about: 'journal' },
  { keys: ['mod+e'], label: 'Write in the day’s notes', group: 'Journal', pane: 'canvas', when: onJournal, run: () => runCommand('note.focus'), inInputs: true, about: 'journal' },
  { keys: ['mod+shift+e'], label: 'File the selected notes as an entry', group: 'Journal', pane: 'canvas', when: onJournal, run: () => runCommand('note.file'), inInputs: true, about: 'journal' },
  { keys: ['mod+m'], label: 'Maximize / restore the day’s notes', group: 'Journal', pane: 'canvas', when: onJournal, run: () => setPref('noteMax', !prefsStore.get().noteMax), inInputs: true, about: 'journal' },
  { keys: ['mod+['], label: 'Previous day', group: 'Journal', pane: 'canvas', when: onJournal, run: () => stepDay(-1), inInputs: true, about: 'journal' },
  { keys: ['mod+]'], label: 'Next day', group: 'Journal', pane: 'canvas', when: onJournal, run: () => stepDay(1), inInputs: true, about: 'journal' },
  { keys: ['mod+.'], label: 'Fold / unfold all entries', group: 'Journal', when: onJournal, run: () => runCommand('journal.toggleFoldAll'), inInputs: true, about: 'journal' },
  { keys: ['delete'], label: 'Archive / unarchive selection', group: 'Tags', pane: 'tags', run: () => runCommand('tags.archive') },
  { keys: ['shift+delete'], label: 'Delete selection', group: 'Tags', pane: 'tags', run: () => runCommand('tags.delete') },
  { keys: ['mod+i'], label: 'Image mode (on / off)', group: 'General', run: () => toggleImageMode(), inInputs: true },
  { keys: ['shift+?'], label: 'Keyboard shortcuts', group: 'General', run: () => toggleHelp() },
  { keys: ['mod+shift+?'], label: 'App shortcuts (shortcuts/<app> entries)', group: 'General', run: () => toggleAppKeys(), inInputs: true },
]

/** Shortcuts handled by an entry's editor itself, listed in the help overlay. */
export const EDITOR_KEYS: [string, string][] = [
  ['Enter', 'New node below (split at caret)'],
  ['Shift+Enter', 'Line break'],
  ['Backspace at start', 'Merge into node above'],
  ['↑ / ↓ at edge', 'Move between nodes and titles'],
  ['Esc', 'Stop editing'],
  ['Paste / drop image or video', 'Add to node gallery'],
  ['Ctrl+click', 'Open link / tag / date in a new tab'],
  ['Shift+click a title', 'Fold / unfold that entry'],
  ['Shift+click', 'Multi-select (tags pane)'],
]

/** The day's notes editor's own keys (components/DayNote/editor.ts), listed in the help overlay. */
export const NOTE_KEYS: [string, string][] = [
  ['Ctrl+F', 'Find and replace in the notes'],
  ['Ctrl+D', 'Select the next occurrence'],
  ['Ctrl+click / Alt+drag', 'Another caret / a column of them'],
  ['Ctrl+Shift+↑ / ↓', 'Move the line up / down'],
  ['Ctrl+Shift+D', 'Duplicate the line'],
  ['Ctrl+Shift+K', 'Delete the line'],
  ['Ctrl+L', 'Select the line'],
  ['Tab / Shift+Tab', 'Indent / outdent'],
]

const KEY_NAMES: Record<string, string> = { BracketLeft: '[', BracketRight: ']' }

/** Normalized combo, e.g. "mod+shift+f". */
export function comboOf(e: KeyboardEvent): string {
  const key = KEY_NAMES[e.code] ?? e.key.toLowerCase()
  const parts: string[] = []
  if (e.ctrlKey || e.metaKey) parts.push('mod')
  if (e.altKey) parts.push('alt')
  if (e.shiftKey && key !== 'shift') parts.push('shift')
  parts.push(key)
  return parts.join('+')
}

export function formatCombo(combo: string): string {
  const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
  return combo
    .split('+')
    .map(
      (k) =>
        ({ mod: isMac ? '⌘' : 'Ctrl', alt: isMac ? '⌥' : 'Alt', shift: 'Shift', arrowleft: '←', arrowright: '→', delete: 'Del', tab: 'Tab', '?': '?' })[k] ??
        k.toUpperCase(),
    )
    .join('+')
}

/** Bindings shown in a Settings section: a pane's (scoped to it or about it), or the journal's. */
export const paneBindings = (section: PaneId | 'journal') =>
  BINDINGS.filter((b) => (b.about ? b.about === section : b.pane === section))

const isEditable = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')

export function handleGlobalKey(e: KeyboardEvent) {
  if (e.defaultPrevented) return
  const combo = comboOf(e)
  const pane = panesStore.get().focus
  for (const b of BINDINGS) {
    if (!b.keys.includes(combo)) continue
    if (b.pane && b.pane !== pane) continue
    if (b.when && !b.when()) continue
    if (!b.inInputs && isEditable(e.target)) continue
    e.preventDefault()
    b.run(pane)
    return
  }
}
