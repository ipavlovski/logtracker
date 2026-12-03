import type { PaneId } from './panes.ts'
import { createStore, persistedStore } from '../../state/store.ts'

export type SpotlightMode = 'tags' | 'search'
export type SettingsSection = 'general' | 'journal' | PaneId

export interface NewEntryDefaults {
  date: string
  category?: string | null
  tags: string[]
  afterEntryId?: string
}

interface UiState {
  spotlight: SpotlightMode | null
  newEntry: NewEntryDefaults | null
  help: boolean
  /** The app-shortcuts window (shortcuts/<app> entries on a keyboard). */
  appKeys: boolean
  /** Open section of the Settings window; null = closed. */
  settings: SettingsSection | null
  /** Per-pane find (ctrl+f) query; undefined = find bar closed. */
  find: Partial<Record<PaneId, string>>
  /** Bumped to re-focus an already open find bar. */
  findFocus: number
  toast: { id: number; message: string } | null
}

export const uiStore = createStore<UiState>({ spotlight: null, newEntry: null, help: false, appKeys: false, settings: null, find: {}, findFocus: 0, toast: null })

export function openSpotlight(mode: SpotlightMode | null) {
  uiStore.set((s) => ({ ...s, spotlight: mode }))
}

export function openNewEntry(defaults: NewEntryDefaults | null) {
  uiStore.set((s) => ({ ...s, newEntry: defaults }))
}

export function toggleHelp(open?: boolean) {
  uiStore.set((s) => ({ ...s, help: open ?? !s.help }))
}

export function toggleAppKeys(open?: boolean) {
  uiStore.set((s) => ({ ...s, appKeys: open ?? !s.appKeys }))
}

export function openSettings(section: SettingsSection | null) {
  uiStore.set((s) => ({ ...s, settings: section }))
}

export function openFind(pane: PaneId) {
  uiStore.set((s) => ({ ...s, find: { ...s.find, [pane]: s.find[pane] ?? '' }, findFocus: s.findFocus + 1 }))
}

export function setFind(pane: PaneId, query: string | undefined) {
  uiStore.set((s) => ({ ...s, find: { ...s.find, [pane]: query } }))
}

let toastId = 0
export function notify(message: string) {
  const id = ++toastId
  uiStore.set((s) => ({ ...s, toast: { id, message } }))
  setTimeout(() => uiStore.set((s) => (s.toast?.id === id ? { ...s, toast: null } : s)), 4000)
}

// Viewer preferences that survive reloads.
// (The theme is the app's: src/state/ui.ts.)
interface Prefs {
  /** Tags pane: list archived entries/nodes (greyed out). */
  showArchived: boolean
  /** Tags pane: a tag view includes entries of its sub-tags. */
  includeSubtags: boolean
  /** Expanded paths in the tag tree. */
  expanded: string[]
  /** The tags pane's focus shortcut (alt+2) restores it when minimized; off, the shortcut skips it while minimized. */
  openHiddenPane: boolean
  /** Image mode (ctrl+i): the panes show only the entries' images, under their categories (journal) and days (tags). */
  imageMode: boolean
}

const DEFAULT_PREFS: Prefs = { showArchived: false, includeSubtags: true, expanded: [], openHiddenPane: true, imageMode: false }

export const prefsStore = persistedStore<Prefs>('logs.prefs.v1', DEFAULT_PREFS, (s) => ({ ...DEFAULT_PREFS, ...(s as Partial<Prefs>) }))

export function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]) {
  prefsStore.set((s) => ({ ...s, [key]: value }))
}

export const toggleImageMode = (on = !prefsStore.get().imageMode) => setPref('imageMode', on)
