import { createStore, persistedStore } from './store.ts'

// Which tab is open, the Settings window, toasts and viewer preferences.

export const TABS = ['dashboard', 'logs', 'images', 'tasks', 'comms', 'digital', 'activity', 'map', 'calendar', 'finance'] as const
export type TabId = (typeof TABS)[number]

export const TAB_TITLES: Record<TabId, string> = {
  dashboard: 'Dashboard',
  logs: 'Logs',
  images: 'Images',
  tasks: 'Tasks',
  calendar: 'Calendar',
  finance: 'Finance',
  comms: 'Communications',
  digital: 'Digital activity',
  activity: 'Activity',
  map: 'Map',
}

interface UiState {
  settings: boolean
  /** The keyboard shortcuts list (Ctrl+/). */
  shortcuts: boolean
  /** The theme picker (Ctrl+Shift+T). */
  themes: boolean
  palette: boolean
  /** Shown bottom centre, oldest first. */
  toasts: Toast[]
}

export interface Toast {
  id: number
  message: string
  /** An error (the default: most toasts report a failed request) or plain news (an import's result). */
  kind: 'error' | 'info'
  /** A button on the toast, e.g. Undo; pressing it dismisses the toast. */
  action?: { label: string; run: () => void }
}

export const uiStore = createStore<UiState>({ settings: false, shortcuts: false, themes: false, palette: false, toasts: [] })

export function openSettings(open: boolean) {
  uiStore.set((s) => ({ ...s, settings: open }))
}

export function openThemes(open: boolean) {
  uiStore.set((s) => ({ ...s, themes: open }))
}

export function openPalette(open: boolean) {
  uiStore.set((s) => ({ ...s, palette: open }))
}

export function openShortcuts(open: boolean) {
  uiStore.set((s) => ({ ...s, shortcuts: open }))
}

const MAX_TOASTS = 3
let toastId = 0

function toast(t: Omit<Toast, 'id'>) {
  const id = ++toastId
  uiStore.set((s) => ({ ...s, toasts: [...s.toasts, { ...t, id }].slice(-MAX_TOASTS) }))
  // One with a button stays longer: there is something to decide.
  setTimeout(() => dismissToast(id), t.action ? 8000 : 4000)
}

export function dismissToast(id: number) {
  uiStore.set((s) => (s.toasts.some((t) => t.id === id) ? { ...s, toasts: s.toasts.filter((t) => t.id !== id) } : s))
}

/** Reports something that went wrong. */
export function notify(message: string, action?: Toast['action']) {
  toast({ message, kind: 'error', action })
}

/** Reports something that happened (an import's result, a change that can be undone). */
export function inform(message: string, action?: Toast['action']) {
  toast({ message, kind: 'info', action })
}

// Viewer preferences that survive reloads.
interface Prefs {
  /** A theme's id (src/themes/), or "system": the preferred dark or light theme, following the OS. */
  theme: string
  /** The themes "system" uses. */
  themeDark: string
  themeLight: string
  tab: TabId
  /** The first day of the week in calendars and heatmaps: 0 Sunday, 1 Monday. */
  weekStart: 0 | 1
  /** The currency amounts are shown in (an ISO 4217 code). */
  currency: string
}

/** True for a code Intl can format amounts in. */
export function validCurrency(code: unknown): code is string {
  if (typeof code !== 'string' || !/^[A-Za-z]{3}$/.test(code)) return false
  try {
    new Intl.NumberFormat(undefined, { style: 'currency', currency: code })
    return true
  } catch {
    return false
  }
}

const DEFAULT_PREFS: Prefs = { theme: 'dark', themeDark: 'dark', themeLight: 'light', tab: 'dashboard', weekStart: 1, currency: 'CAD' }

export const prefsStore = persistedStore<Prefs>('prefs.v1', DEFAULT_PREFS, (s) => {
  const p = { ...DEFAULT_PREFS, ...(s as Partial<Prefs>) }
  const id = (v: unknown, d: string) => (typeof v === 'string' && v ? v : d)
  return { ...p, theme: id(p.theme, 'dark'), themeDark: id(p.themeDark, 'dark'), themeLight: id(p.themeLight, 'light'), tab: TABS.includes(p.tab) ? p.tab : 'dashboard', weekStart: p.weekStart === 0 ? 0 : 1, currency: validCurrency(p.currency) ? p.currency : DEFAULT_PREFS.currency }
})

export function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]) {
  prefsStore.set((s) => ({ ...s, [key]: value }))
}

/** The tab the Dashboard was opened from (however it was), to go back to. */
let beforeDashboard: TabId = 'logs'

export function openTab(tab: TabId) {
  const from = prefsStore.get().tab
  if (tab === 'dashboard' && from !== 'dashboard') beforeDashboard = from
  setPref('tab', tab)
}

/** A tab's digit: Ctrl+1…9 for the nine tabs in their order, Ctrl+0 for the Dashboard. */
export const tabDigit = (tab: TabId) => TABS.indexOf(tab)

/** Ctrl+Space: to the Dashboard, and from it back to the tab that was open. */
export function toggleDashboard() {
  openTab(prefsStore.get().tab === 'dashboard' ? beforeDashboard : 'dashboard')
}
