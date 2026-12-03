import { useEffect, useState } from 'react'
import type { SettingsDTO } from '../../shared/types.ts'
import { api, unwrap } from '../client/api.ts'
import { emitChange } from '../client/bus.ts'
import { openChat } from '../client/nav.ts'
import { useStore } from '../client/store.ts'
import { closeSettings, notify, openSettings, settingsStore, toastStore } from '../client/ui.ts'
import { AiChats } from './AiChats/AiChats.tsx'
import styles from './App.module.css'

/** The whole page: a bar, the chats, the settings dialog and the toast. */
export function App() {
  // Chats logged elsewhere (a scan, the MCP server) show up when the tab regains focus.
  useEffect(() => {
    const onVisible = () => document.visibilityState === 'visible' && emitChange()
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])
  return (
    <div className={styles.app}>
      <header className={styles.bar}>
        <a
          className={styles.brand}
          href="/"
          onClick={(e) => {
            e.preventDefault()
            openChat(null)
          }}
        >
          <Logo />
          ai<span>lib</span>
        </a>
        <div className={styles.barActions}>
          <button onClick={openSettings}>Settings</button>
          <ThemeToggle />
        </div>
      </header>
      <main className={styles.main}>
        <AiChats />
      </main>
      <Settings />
      <Toast />
    </div>
  )
}

function Logo() {
  return (
    <svg viewBox="0 0 32 32" width="18" height="18" aria-hidden>
      <rect width="32" height="32" rx="8" fill="currentColor" opacity="0.12" />
      <circle cx="11" cy="12" r="3.2" fill="#d97757" />
      <circle cx="21" cy="12" r="3.2" fill="#c9a26b" />
      <circle cx="11" cy="21" r="3.2" fill="#6d9df0" />
      <circle cx="21" cy="21" r="3.2" fill="#a48be0" />
    </svg>
  )
}

type Theme = 'light' | 'dark'

/** Dark (the default) or light, remembered in localStorage; Page.astro applies it before paint. */
function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>('dark')
  useEffect(() => setTheme(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'), [])
  const flip = () => {
    const t: Theme = theme === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = t
    try {
      localStorage.setItem('theme', t)
    } catch {
      // storage blocked
    }
    setTheme(t)
  }
  return (
    <button onClick={flip} title={theme === 'dark' ? 'Light theme' : 'Dark theme'} aria-label="Toggle theme">
      {theme === 'dark' ? '☀' : '☾'}
    </button>
  )
}

function Settings() {
  const open = useStore(settingsStore, (s) => s)
  const [settings, setSettings] = useState<SettingsDTO | null>(null)
  // Live claude.ai sync through Logtracker: undefined while it isn't connected.
  const [claudeLive, setClaudeLive] = useState<boolean | undefined | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setClaudeLive(null)
    unwrap(api.settings.$get()).then(setSettings, (e: Error) => notify(e.message))
    unwrap(api.sources.$get()).then((r) => setClaudeLive(r.sources.find((s) => s.source === 'claude-chat')?.connected), () => setClaudeLive(undefined))
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeSettings()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (!open) return null
  const save = async (patch: { autoScan?: boolean }) => {
    setBusy(true)
    try {
      setSettings(await unwrap(api.settings.$patch({ json: patch })))
      emitChange()
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={styles.backdrop} onMouseDown={(e) => e.target === e.currentTarget && closeSettings()}>
      <div className={styles.dialog} role="dialog" aria-label="Settings">
        <h2>Settings</h2>
        <label className={styles.check}>
          <input type="checkbox" checked={settings?.autoScan ?? true} disabled={!settings || busy} onChange={(e) => void save({ autoScan: e.target.checked })} />
          Scan every source in the background (every 10 minutes)
        </label>

        <h3>claude.ai</h3>
        <p className={styles.help}>
          claude.ai (and Claude Desktop’s chats) sync through Logtracker: claude.ai answers only browsers, so Logtracker fetches them with its own claude.ai
          sign-in while it runs. To connect, open Logtracker → Digital → AI → Connect claude.ai.
        </p>
        <p className={styles.help}>
          {claudeLive === null
            ? 'Checking…'
            : claudeLive
              ? 'Logtracker is connected: Scan syncs your claude.ai chats.'
              : claudeLive === false
                ? 'Logtracker is running, but claude.ai refused its session: connect claude.ai again in Logtracker.'
                : 'Logtracker isn’t connected: it isn’t running, or isn’t signed in to claude.ai.'}
        </p>
        <div className={styles.dialogEnd}>
          <button onClick={closeSettings}>Close</button>
        </div>
      </div>
    </div>
  )
}

function Toast() {
  const toast = useStore(toastStore, (t) => t)
  if (!toast) return null
  return (
    <div className={styles.toast} role="status">
      {toast.message}
    </div>
  )
}
