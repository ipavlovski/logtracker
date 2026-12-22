import { useEffect } from 'react'
import { api, unwrap } from '../api.ts'
import { createStore, useStore } from '../state/store.ts'
import { prefsStore, setPref } from '../state/ui.ts'
import { BUILT_IN, cssVars, fromUser, type Theme } from './themes.ts'

// Which theme shows. The choice (prefsStore.theme) is a theme's id, or "system": then the preferred dark or light
// theme, following the OS. The picker previews a theme without choosing it. Applying one sets its colours as CSS
// variables on <html> and keeps a copy in localStorage, which index.html applies before the page draws (no flash of
// the default colours), and tells the desktop app the title bar's colours.

export const SYSTEM = 'system'
/** Read by the inline script in index.html: keep the two in step. */
const APPLIED_KEY = 'theme.applied.v1'

interface ThemesState {
  user: Theme[]
  /** Shown instead of the chosen theme while the picker is open. */
  preview: string | null
  osDark: boolean
}

const media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null
const store = createStore<ThemesState>({ user: [], preview: null, osDark: media?.matches ?? true })
media?.addEventListener('change', (e) => store.set((s) => ({ ...s, osDark: e.matches })))

export const allThemes = (user = store.get().user): Theme[] => [...BUILT_IN, ...user]

/** The theme an id (or "system") stands for right now; an id that no longer exists falls back to its kind's default. */
function resolve(id: string, s: ThemesState): Theme {
  const prefs = prefsStore.get()
  const want = id === SYSTEM ? (s.osDark ? prefs.themeDark : prefs.themeLight) : id
  return allThemes(s.user).find((t) => t.id === want) ?? BUILT_IN.find((t) => t.id === (id === SYSTEM && !s.osDark ? 'light' : 'dark'))!
}

export function previewTheme(id: string | null) {
  store.set((s) => (s.preview === id ? s : { ...s, preview: id }))
}

/** Chooses a theme. While following the OS, picking one makes it the preferred theme of its kind instead. */
export function chooseTheme(id: string) {
  const t = allThemes().find((x) => x.id === id)
  if (id !== SYSTEM && prefsStore.get().theme === SYSTEM && t) setPref(t.kind === 'dark' ? 'themeDark' : 'themeLight', id)
  else setPref('theme', id)
}

/** User themes from the data folder's themes/; called at start and when Settings or the picker opens. */
export function loadUserThemes() {
  unwrap(api.themes.$get()).then(
    (r) => store.set((s) => ({ ...s, user: r.themes.map(fromUser) })),
    () => {},
  )
}

export function useThemes(): Theme[] {
  const user = useStore(store, (s) => s.user)
  return [...BUILT_IN, ...user]
}

function apply(t: Theme) {
  const root = document.documentElement
  const vars = cssVars(t)
  // data-theme is the kind: styles that differ between dark and light themes (heatmap hues, the map) go by it.
  root.dataset.theme = t.kind
  root.dataset.themeId = t.id
  root.style.colorScheme = t.kind
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v)
  try {
    localStorage.setItem(APPLIED_KEY, JSON.stringify({ kind: t.kind, vars }))
  } catch {
    // storage blocked: the next start flashes the default colours, nothing more
  }
  // The window buttons Windows draws over the top bar, and the window's colour before the page loads next time.
  void window.desktop?.setTitleBar({ color: t.colors.bg2, symbolColor: t.colors.text, background: t.colors.bg })
}

/** The theme showing now (the preview, if one is open), applied whenever it changes. Called once, by App. */
export function useAppliedTheme(): Theme {
  const s = useStore(store, (x) => x)
  const chosen = useStore(prefsStore, (p) => p.theme)
  // Re-resolved when the preferred themes change too.
  const dark = useStore(prefsStore, (p) => p.themeDark)
  const light = useStore(prefsStore, (p) => p.themeLight)
  const theme = resolve(s.preview ?? chosen, s)
  const key = `${theme.id}|${JSON.stringify(theme.colors)}|${dark}|${light}`
  useEffect(() => apply(theme), [key]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(loadUserThemes, [])
  return theme
}

/** Dark or light: for the few things drawn outside CSS (the map's layers and basemap). */
export function useThemeKind() {
  const s = useStore(store, (x) => x)
  const chosen = useStore(prefsStore, (p) => p.theme)
  useStore(prefsStore, (p) => p.themeDark + p.themeLight)
  return resolve(s.preview ?? chosen, s).kind
}
