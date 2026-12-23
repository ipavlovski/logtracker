import { lazy, Suspense, useEffect, useState, type ComponentType } from 'react'
import { versionLabel } from '../shared/versions.ts'
import { Activity } from './components/Activity/Activity.tsx'
import { Calendar } from './components/Calendar/Calendar.tsx'
import { Images } from './components/Images/Images.tsx'
import { Comms } from './components/Comms/Comms.tsx'
import { Dashboard } from './components/Dashboard/Dashboard.tsx'
import { Digital } from './components/Digital/Digital.tsx'
import { ErrorBoundary } from './components/ErrorBoundary/ErrorBoundary.tsx'
import { Finance } from './components/Finance/Finance.tsx'
import { Logs, LogsTools } from './logs/Logs.tsx'
import { Settings } from './components/Settings/Settings.tsx'
import { Shortcuts } from './components/Shortcuts/Shortcuts.tsx'
import { Tasks } from './components/Tasks/Tasks.tsx'
import { Palette } from './components/Palette/Palette.tsx'
import { ThemePicker } from './components/ThemePicker/ThemePicker.tsx'
import { Updates } from './components/Updates/Updates.tsx'
import { SETTINGS_ICON, TAB_ICONS } from './icons.tsx'
import { useStore } from './state/store.ts'
import { TabActiveContext } from './state/tabActive.ts'
import { inTextField, redo, undo } from './state/history.ts'
import { useReminders } from './reminders.ts'
import { dismissToast, openPalette, openSettings, openShortcuts, openThemes, openTab, prefsStore, toggleDashboard, TAB_TITLES, TABS, uiStore, type TabId } from './state/ui.ts'
import { updatesStore } from './state/updates.ts'
import { useAppliedTheme } from './themes/state.ts'
import styles from './App.module.css'

// One window, one tab shown at a time: a top bar (which is also the window's title bar in the desktop app) with the
// logo, which opens the Dashboard, and the other tabs in a row; the open tab fills the rest. The Logs tab adds its
// search and buttons to the bar.

// Shorter names for the top bar; the full title is the button's tooltip.
const TAB_LABELS: Partial<Record<TabId, string>> = { comms: 'Comms', digital: 'Digital' }


// MapLibre + deck.gl are large: loaded only when the tab opens.
const MapTab = lazy(() => import('./components/Map/MapTab.tsx').then((m) => ({ default: m.MapTab })))

const VIEWS: Record<TabId, ComponentType> = {
  dashboard: Dashboard,
  logs: Logs,
  images: Images,
  tasks: Tasks,
  calendar: Calendar,
  finance: Finance,
  comms: Comms,
  digital: Digital,
  activity: Activity,
  map: MapTab,
}

export function App() {
  useAppliedTheme()
  const tab = useStore(prefsStore, (s) => s.tab)
  // Tabs stay mounted once opened, hidden while another is shown: scroll position and unsaved input survive a switch.
  const [opened, setOpened] = useState<TabId[]>([tab])
  if (!opened.includes(tab)) setOpened([...opened, tab])

  useReminders()
  // Ctrl+Z, Ctrl+Shift+Z / Ctrl+Y undo and redo in the open tab; Ctrl+1…9 switch tabs, Ctrl+0 is the Dashboard and Ctrl+Space goes to it and back; Ctrl+, opens Settings; Ctrl+/ lists the shortcuts; Ctrl+Shift+T picks a theme; Ctrl+Shift+P opens the command palette (keep
  // Shortcuts.tsx in step).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.code === 'KeyP') {
        e.preventDefault()
        openPalette(!uiStore.get().palette)
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.code === 'KeyT') {
        e.preventDefault()
        openThemes(!uiStore.get().themes)
        return
      }
      // Undo and redo for the open tab; a text field keeps its own.
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.code === 'KeyZ' || e.code === 'KeyY') && !inTextField(e.target) && !document.querySelector('[aria-modal="true"]')) {
        e.preventDefault()
        void (e.code === 'KeyY' || e.shiftKey ? redo() : undo())
        return
      }
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return
      if (e.key === ',') {
        e.preventDefault()
        openSettings(!uiStore.get().settings)
      }
      if (e.key === '/' || e.code === 'Slash') {
        e.preventDefault()
        openShortcuts(!uiStore.get().shortcuts)
      }
      if (e.code === 'Space') {
        e.preventDefault()
        toggleDashboard()
      }
      // TABS starts with the Dashboard: its index is each tab's digit (tabDigit).
      const n = '0123456789'.indexOf(e.key)
      if (n >= 0 && TABS[n]) {
        e.preventDefault()
        openTab(TABS[n])
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className={styles.app}>
      <header className={styles.topbar}>
        <button className={`${styles.brand} ${tab === 'dashboard' ? styles.active : ''}`} aria-current={tab === 'dashboard' ? 'page' : undefined} onClick={() => openTab('dashboard')} title="Dashboard (Ctrl+0, or Ctrl+Space to go there and back)">
          logtracker
        </button>
        <nav className={styles.tabs} role="tablist">
          {TABS.map((t, i) =>
            t === 'dashboard' ? null : (
              <button key={t} role="tab" aria-selected={t === tab} className={t === tab ? styles.active : ''} onClick={() => openTab(t)} title={`${TAB_TITLES[t]} (Ctrl+${i})`}>
                {TAB_ICONS[t]}
                <span>{TAB_LABELS[t] ?? TAB_TITLES[t]}</span>
              </button>
            ),
          )}
        </nav>
        {tab === 'logs' && <LogsTools />}
        <SettingsButton />
      </header>
      <main className={styles.main}>
        {TABS.filter((t) => opened.includes(t)).map((t) => {
          const View = VIEWS[t]
          return (
            <section key={t} className={t === tab ? styles.pane : `${styles.pane} ${styles.hidden}`} aria-hidden={t !== tab} role="tabpanel" aria-label={TAB_TITLES[t]}>
              <TabActiveContext.Provider value={t === tab}>
                <ErrorBoundary name={TAB_TITLES[t]}>
                  <Suspense fallback={null}>
                    <View />
                  </Suspense>
                </ErrorBoundary>
              </TabActiveContext.Provider>
            </section>
          )
        })}
      </main>
      <Settings />
      <Shortcuts />
      <ThemePicker />
      <Palette />
      <Updates />
      <UpdatePrompt />
      <Toasts />
    </div>
  )
}

/** Opens Settings (theme, tray, updates…); the dot means an update is downloading or ready. */
function SettingsButton() {
  const state = useStore(updatesStore, (s) => s.status?.state)
  const pending = state === 'available' || state === 'downloading' || state === 'ready'
  return (
    <button className={styles.icon} onClick={() => openSettings(true)} title={pending ? 'Settings (Ctrl+,): an update is downloading or ready' : 'Settings (Ctrl+,)'}>
      {SETTINGS_ICON}
      {pending && <i className={styles.badge} />}
    </button>
  )
}

/** Desktop app only: offers a restart once an update has downloaded (it also installs on quit). */
function UpdatePrompt() {
  const status = useStore(updatesStore, (s) => s.status)
  if (status?.state !== 'ready') return null
  return (
    <div className={styles.update} role="status">
      Version {versionLabel(status.version)} is ready.
      <button onClick={() => window.desktop!.installUpdate()}>Restart to update</button>
    </div>
  )
}

function Toasts() {
  const toasts = useStore(uiStore, (s) => s.toasts)
  if (!toasts.length) return null
  return (
    <div className={styles.toasts}>
      {toasts.map((t) => (
        <div key={t.id} className={`${styles.toast} ${t.kind === 'error' ? styles.error : ''}`} role={t.kind === 'error' ? 'alert' : 'status'}>
          <span>{t.message}</span>
          {t.action && (
            <button
              onClick={() => {
                dismissToast(t.id)
                t.action!.run()
              }}
            >
              {t.action.label}
            </button>
          )}
          <button className={styles.dismiss} onClick={() => dismissToast(t.id)} aria-label="Dismiss">
            ✕
          </button>
        </div>
      ))}
    </div>
  )
}
