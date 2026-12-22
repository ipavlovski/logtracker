import { Fragment, useEffect } from 'react'
import { Modal } from './components/Modal/Modal.tsx'
import { NewEntryDialog } from './components/NewEntryDialog/NewEntryDialog.tsx'
import { Pane } from './components/Pane/Pane.tsx'
import { Settings } from './components/Settings/Settings.tsx'
import { AppShortcuts } from './components/Shortcuts/Shortcuts.tsx'
import { Splitter } from './components/Splitter/Splitter.tsx'
import { Spotlight } from './components/Spotlight/Spotlight.tsx'
import { TagOpDialog } from './components/Tags/TagOpDialog.tsx'
import { BINDINGS, EDITOR_KEYS, formatCombo, handleGlobalKey, NOTE_KEYS } from './shortcuts.ts'
import { panesStore, PANES } from './state/panes.ts'
import { useStore } from '../state/store.ts'
import { watchServerChanges } from './state/bus.ts'
import { openSettings, openSpotlight, prefsStore, toggleHelp, toggleImageMode, uiStore } from './state/ui.ts'
import styles from './Logs.module.css'

// The Logs tab (logcadence, merged in): the canvas and tags panes, their tab bars right under the app's top bar, which
// holds the logs' search, image mode, shortcut list and settings while this tab is open (LogsTools). The app shows one
// tab at a time, so the logs' keyboard shortcuts and their live updates from the server run only while this tab is open.

// Changes made elsewhere (the MCP server, the capture extension) reach the open panes; started once, on first open.
let watching = false

export function Logs() {
  const open = useStore(panesStore, (s) => s.open)
  const weights = useStore(panesStore, (s) => s.weights)

  useEffect(() => {
    if (!watching) watchServerChanges()
    watching = true
    window.addEventListener('keydown', handleGlobalKey)
    return () => window.removeEventListener('keydown', handleGlobalKey)
  }, [])

  return (
    <div className={styles.logs}>
      <main className={styles.panes}>
        {PANES.map((id, i) => (
          <Fragment key={id}>
            {i > 0 && <Splitter left={PANES[i - 1]!} right={id} />}
            {/* The minimized tags pane is just its tab bar; drag its splitter out or click a tab to restore it. */}
            <div className={open[id] ? styles.paneSlot : styles.paneBar} data-slot={id} style={open[id] ? { flexGrow: weights[id] } : undefined}>
              <Pane id={id} />
            </div>
          </Fragment>
        ))}
      </main>
      <Spotlight />
      <NewEntryDialog />
      <TagOpDialog />
      <Help />
      <Toast />
      <Settings />
      <AppShortcuts />
    </div>
  )
}

/** The logs' part of the app's top bar (App.tsx shows it while the Logs tab is open): search in the space the tabs
 *  leave, then image mode, the shortcut list and the Logs settings, next to the app's own Settings. */
export function LogsTools() {
  return (
    <div className={styles.tools}>
      <SearchBox />
      <ImageModeButton />
      <HelpButton />
      <SettingsButton />
    </div>
  )
}

/** Looks like a search field; opens the search spotlight, where the typing happens. */
function SearchBox() {
  return (
    <button className={styles.search} onClick={() => openSpotlight('search')} title="Search everything (Ctrl+Shift+F)">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
      <span className={styles.searchText}>Search entries and notes…</span>
      <kbd>{formatCombo('mod+shift+f')}</kbd>
    </button>
  )
}

/** Image mode (ctrl+i): the panes show only images, under their categories and days. */
function ImageModeButton() {
  const on = useStore(prefsStore, (s) => s.imageMode)
  return (
    <button
      className={`${styles.iconButton} ${on ? styles.toggleOn : ''}`}
      aria-pressed={on}
      aria-label="Image mode"
      onClick={() => toggleImageMode()}
      title={on ? 'Back to entries (Ctrl+I)' : 'Image mode: only the images (Ctrl+I)'}
    >
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <circle cx="9" cy="10" r="1.6" />
        <path d="m21 16-5-5-9 9" />
      </svg>
    </button>
  )
}

function Help() {
  const open = useStore(uiStore, (s) => s.help)
  if (!open) return null
  const groups = [...new Set(BINDINGS.map((b) => b.group))]
  return (
    <Modal title="Keyboard shortcuts" onClose={() => toggleHelp(false)}>
      {groups.map((g) => (
        <section key={g} className={styles.helpGroup}>
          <h3>{g}</h3>
          {[...new Set(BINDINGS.filter((b) => b.group === g).map((b) => b.label))].map((label) => (
            <div key={label} className={styles.helpRow}>
              <span>{label}</span>
              <span>
                {BINDINGS.filter((b) => b.label === label).flatMap((b) => b.keys).map((k) => (
                  <kbd key={k}>{formatCombo(k)}</kbd>
                ))}
              </span>
            </div>
          ))}
        </section>
      ))}
      {(
        [
          ['Editing an entry', EDITOR_KEYS],
          ['Writing in the day’s notes', NOTE_KEYS],
        ] as const
      ).map(([title, keys]) => (
        <section key={title} className={styles.helpGroup}>
          <h3>{title}</h3>
          {keys.map(([k, label]) => (
            <div key={k} className={styles.helpRow}>
              <span>{label}</span>
              <kbd>{k}</kbd>
            </div>
          ))}
        </section>
      ))}
      <p className={styles.helpNote}>These work while the Logs tab is open. Ctrl+1…9 switch the app's tabs, Ctrl+, opens its Settings and Ctrl+/ lists its shortcuts. Browsers reserve Ctrl+W / Ctrl+N / Ctrl+T / Ctrl+Tab; use the Alt variants on the web where there are some.</p>
    </Modal>
  )
}

/** The logs' shortcuts (shift+?). */
function HelpButton() {
  return (
    <button className={styles.iconButton} onClick={() => toggleHelp()} title={`The Logs tab's keyboard shortcuts (${formatCombo('shift+?')})`} aria-label="Logs keyboard shortcuts">
      ?
    </button>
  )
}

/** Opens the Logs settings (panes, shortcuts, export and import). Sliders, not a cog: the app's own Settings are the
 *  cog next to it. */
function SettingsButton() {
  return (
    <button className={styles.iconButton} onClick={() => openSettings('general')} title="Logs settings" aria-label="Logs settings">
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
        <circle cx="15" cy="7" r="2" />
        <circle cx="9" cy="17" r="2" />
      </svg>
    </button>
  )
}

function Toast() {
  const toast = useStore(uiStore, (s) => s.toast)
  return toast ? (
    <div className={styles.toast} role="status">
      {toast.message}
    </div>
  ) : null
}
