import { useEffect, useState } from 'react'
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
  const [settings, setSettings] = useState<{ autoScan: boolean; claudeSessionKey: string | null } | null>(null)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setKey('')
    unwrap(api.settings.$get()).then(setSettings, (e: Error) => notify(e.message))
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeSettings()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (!open) return null
  const save = async (patch: { autoScan?: boolean; claudeSessionKey?: string | null }) => {
    setBusy(true)
    try {
      setSettings(await unwrap(api.settings.$patch({ json: patch })))
      setKey('')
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
          claude.ai (and Claude Desktop’s chats) sync with a claude.ai session key. Logtracker saves it here on its own once it is signed in (Digital → AI →
          Connect claude.ai), and again whenever claude.ai renews it. Or paste one: on claude.ai, open the developer tools (F12) → Application → Cookies →
          https://claude.ai, and copy the value of <code>sessionKey</code>. It lasts until you sign out of claude.ai.
        </p>
        <p className={styles.help}>{settings?.claudeSessionKey ? `A session key is saved (${settings.claudeSessionKey}).` : 'No session key saved.'}</p>
        <form
          className={styles.keyRow}
          onSubmit={(e) => {
            e.preventDefault()
            if (key.trim()) void save({ claudeSessionKey: key })
          }}
        >
          <input type="password" value={key} placeholder="sk-ant-sid…" autoComplete="off" spellCheck={false} onChange={(e) => setKey(e.target.value)} />
          <button type="submit" disabled={busy || !key.trim()}>
            Save
          </button>
          {settings?.claudeSessionKey && (
            <button type="button" disabled={busy} onClick={() => void save({ claudeSessionKey: null })}>
              Remove
            </button>
          )}
        </form>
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
