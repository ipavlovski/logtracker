import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import type { TrayPrefs } from '../../../shared/desktop.ts'
import type { BackupDTO, ProjectDTO } from '../../../shared/types.ts'
import { versionLabel } from '../../../shared/versions.ts'
import { api, unwrap } from '../../api.ts'
import { useFetch } from '../../hooks/useFetch.ts'
import { emitChange } from '../../state/bus.ts'
import { PALETTE, projectColor, useProjects } from '../../state/projects.ts'
import { useStore } from '../../state/store.ts'
import { notify, openSettings, openThemes, prefsStore, setPref, uiStore, validCurrency } from '../../state/ui.ts'
import { loadUserThemes, SYSTEM, useThemes } from '../../themes/state.ts'
import { openUpdates, updatesStore } from '../../state/updates.ts'
import { Modal } from '../Modal/Modal.tsx'
import styles from './Settings.module.css'

// The Settings window: projects, appearance, the tray app (start with Windows, recording), the data folder, backups
// and updates.

export function Settings() {
  const open = useStore(uiStore, (s) => s.settings)
  return open ? <SettingsWindow /> : null
}

function SettingsWindow() {
  const close = () => openSettings(false)
  const theme = useStore(prefsStore, (s) => s.theme)
  const themeDark = useStore(prefsStore, (s) => s.themeDark)
  const themeLight = useStore(prefsStore, (s) => s.themeLight)
  const weekStart = useStore(prefsStore, (s) => s.weekStart)
  const currency = useStore(prefsStore, (s) => s.currency)
  return (
    <Modal large className={styles.window} title="Settings" onClose={close}>
      <header className={styles.header}>
        <h2>Settings</h2>
        <button onClick={close} title="Close (Esc)" aria-label="Close">
          ✕
        </button>
      </header>
      <div className={styles.body}>
        <article className={styles.content}>
          <ProjectsGroup />
          {window.desktop && <DesktopGroups />}
          <BackupsGroup />
          <Group title="Appearance">
            <Row label="Theme" hint="Ctrl+Shift+T opens the picker anywhere: try themes on with ↑ and ↓.">
              <ThemeSelect value={theme} onChange={(id) => setPref('theme', id)} system />
            </Row>
            {theme === SYSTEM && (
              <>
                <Row label="When the system is dark">
                  <ThemeSelect value={themeDark} onChange={(id) => setPref('themeDark', id)} kind="dark" />
                </Row>
                <Row label="When the system is light">
                  <ThemeSelect value={themeLight} onChange={(id) => setPref('themeLight', id)} kind="light" />
                </Row>
              </>
            )}
            <div className={styles.row}>
              <div>
                <div>Your own themes</div>
                <div className={styles.hint}>A .json file per theme in the data folder’s themes folder; README.txt there lists the colours.</div>
              </div>
              <span className={styles.projectTools}>
                {window.desktop && <button onClick={() => void window.desktop!.showDataFolder('themes')}>Open folder</button>}
                <button
                  onClick={() => {
                    openSettings(false)
                    openThemes(true)
                  }}
                >
                  Browse themes…
                </button>
              </span>
            </div>
          </Group>
          <Group title="Region">
            <Row label="Week starts on" hint="In the calendars and the Dashboard's heatmaps.">
              <div className={styles.segmented} role="radiogroup" aria-label="Week starts on">
                {([1, 0] as const).map((d) => (
                  <button key={d} role="radio" aria-checked={weekStart === d} className={weekStart === d ? styles.on : ''} onClick={() => setPref('weekStart', d)}>
                    {d ? 'Monday' : 'Sunday'}
                  </button>
                ))}
              </div>
            </Row>
            <Row label="Currency" hint="A three-letter code (CAD, USD, EUR…): how amounts are shown in Finance and on the Dashboard.">
              <input
                className={styles.code}
                defaultValue={currency}
                key={currency}
                maxLength={3}
                aria-label="Currency code"
                onBlur={(e) => {
                  const code = e.target.value.trim().toUpperCase()
                  if (code === currency) return
                  if (validCurrency(code)) setPref('currency', code)
                  else {
                    notify(`${code || 'That'} isn’t a currency code`)
                    e.target.value = currency
                  }
                }}
                onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              />
            </Row>
          </Group>
          <Group title="Keyboard">
            <p className={styles.note}>Ctrl+1 … Ctrl+9 and Ctrl+0 switch tabs; Ctrl+, opens Settings; Ctrl+/ lists every shortcut.</p>
          </Group>
        </article>
      </div>
    </Modal>
  )
}

/** Projects: what activities are for. Tasks belong to one; checklists, activity, trips, digital activity, messages,
 *  spending and events are tagged with one in their tabs. */
function ProjectsGroup() {
  const projects = useProjects()
  const [title, setTitle] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const fail = (err: Error) => notify(err.message)
  const patch = (p: ProjectDTO, json: { title?: string; color?: string; archived?: boolean; position?: number }) =>
    unwrap(api.projects[':id'].$patch({ param: { id: p.id }, json })).then(() => emitChange(), fail)
  const add = () => {
    if (!title.trim()) return
    unwrap(api.projects.$post({ json: { title: title.trim(), color: PALETTE[projects.length % PALETTE.length]! } })).then(() => {
      setTitle('')
      emitChange()
    }, fail)
  }
  const del = (p: ProjectDTO) =>
    confirm(`Delete ${p.title}? Its tasks and progress notes are deleted too; whatever else was tagged with it is untagged. Archiving hides it and keeps everything.`) &&
    unwrap(api.projects[':id'].$delete({ param: { id: p.id } })).then(() => emitChange(), fail)
  const active = projects.filter((p) => !p.archived)
  const shown = projects.filter((p) => showArchived || !p.archived)
  // Moving swaps places with the neighbour among the active ones.
  const move = (p: ProjectDTO, by: -1 | 1) => {
    const other = active[active.indexOf(p) + by]
    if (!other) return
    void Promise.all([patch(p, { position: other.position }), patch(other, { position: p.position })])
  }

  return (
    <Group title="Projects">
      <p className={styles.note}>What activities are for. Tasks are organized by project; checklists, activity, map trips, digital activity, communications, spending and calendar events can be tagged with one in their tabs.</p>
      {shown.map((p) => (
        <div key={p.id} className={`${styles.row} ${styles.project} ${p.archived ? styles.archived : ''}`}>
          <input type="color" value={projectColor(p, projects)} onChange={(e) => void patch(p, { color: e.target.value })} aria-label={`${p.title} colour`} style={{ '--c': projectColor(p, projects) } as CSSProperties} />
          <input
            className={styles.projectTitle}
            defaultValue={p.title}
            key={p.title}
            onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== p.title && void patch(p, { title: e.target.value.trim() })}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            aria-label="Project name"
          />
          <span className={styles.projectTools}>
            {!p.archived && (
              <>
                <button onClick={() => move(p, -1)} disabled={active[0] === p} title="Move up" aria-label={`Move ${p.title} up`}>
                  ↑
                </button>
                <button onClick={() => move(p, 1)} disabled={active.at(-1) === p} title="Move down" aria-label={`Move ${p.title} down`}>
                  ↓
                </button>
              </>
            )}
            <button onClick={() => void patch(p, { archived: !p.archived })}>{p.archived ? 'Unarchive' : 'Archive'}</button>
            <button onClick={() => del(p)}>Delete</button>
          </span>
        </div>
      ))}
      <div className={styles.row}>
        <input className={styles.projectTitle} value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} placeholder="New project" aria-label="New project" />
        <span className={styles.projectTools}>
          {projects.some((p) => p.archived) && <button onClick={() => setShowArchived((v) => !v)}>{showArchived ? 'Hide archived' : 'Show archived'}</button>}
          <button onClick={add} disabled={!title.trim()}>
            Add
          </button>
        </span>
      </div>
    </Group>
  )
}

/** Desktop app only: the tray app's settings, the data folder and updates. */
function DesktopGroups() {
  const desktop = window.desktop!
  const { app, status } = useStore(updatesStore, (s) => s)
  const [prefs, setPrefs] = useState<TrayPrefs | null>(null)
  useEffect(() => void desktop.trayPrefs().then(setPrefs), [desktop])
  const set = (p: Partial<TrayPrefs>) => void desktop.setTrayPrefs(p).then(setPrefs)
  const pending = status?.state === 'available' || status?.state === 'downloading' || status?.state === 'ready'

  return (
    <>
      <Group title="Background">
        <p className={styles.note}>Closing the window keeps Logtracker running in the tray, recording activity and importing in the background. Quit it from the tray icon’s menu.</p>
        {prefs && (
          <>
            <Check checked={prefs.launchAtLogin} onChange={(v) => set({ launchAtLogin: v })} label="Start with Windows" hint="Starts hidden in the tray when you sign in (installed app only)." />
            <Check checked={prefs.recordingPaused} onChange={(v) => set({ recordingPaused: v })} label="Pause activity recording" hint="No keyboard and mouse activity is recorded until this is turned off again." />
          </>
        )}
      </Group>
      <Group title="Data">
        <Row label="Data folder" hint={app?.dataDir}>
          <button onClick={() => void desktop.showDataFolder()}>Show</button>
        </Row>
        <Row label="Log file" hint="What the app did in the background: imports, scans, errors.">
          <button onClick={() => void desktop.showLogFile()}>Show</button>
        </Row>
      </Group>
      <Group title="Updates">
        <Row label={app ? `Installed ${versionLabel(app.version)}${app.channel === 'dev' ? ' · LogtrackerDev' : ''}` : 'Installed version'} hint={pending ? 'An update is downloading or ready.' : undefined}>
          <button
            onClick={() => {
              openSettings(false)
              openUpdates(true)
            }}
          >
            {pending && <i className={styles.dot} />}
            Updates and releases
          </button>
        </Row>
      </Group>
    </>
  )
}

const REASON: Record<BackupDTO['reason'], string> = { manual: 'made by hand', daily: 'daily', 'before-update': 'before an update', 'before-restore': 'before a restore' }
const megabytes = (bytes: number) => `${(bytes / 1_048_576).toFixed(bytes < 10_485_760 ? 1 : 0)} MB`
const when = (t: number) => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** Backups of the databases: made daily and before each update's migrations; any can be put back (at a restart). */
function BackupsGroup() {
  const [bump, setBump] = useState(0)
  const [busy, setBusy] = useState(false)
  const [all, setAll] = useState(false)
  const { data, error } = useFetch(`backups|${bump}`, (signal) => unwrap(api.backups.$get({}, { init: { signal } })))
  const reload = () => setBump((n) => n + 1)
  const fail = (err: Error) => notify(err.message)
  const backUp = () => {
    setBusy(true)
    unwrap(api.backups.$post())
      .then(reload, fail)
      .finally(() => setBusy(false))
  }
  const restore = (b: BackupDTO) => {
    if (!confirm(`Restore the backup of ${when(b.createdAt)}?\n\nEverything entered since then is replaced by the backup. The databases as they are now are kept as a "before a restore" backup, so this can be reversed.`)) return
    unwrap(api.backups[':name'].restore.$post({ param: { name: b.name } })).then(() => (window.desktop ? void window.desktop.restart() : reload()), fail)
  }
  const cancel = () => unwrap(api.backups.restore.$delete()).then(reload, fail)
  const backups = data?.backups ?? []
  const shown = all ? backups : backups.slice(0, 5)

  return (
    <Group title="Backups">
      <p className={styles.note}>
        The databases are copied once a day and before an update changes them; the newest 14 of those are kept. Pasted images, videos and GPS files are not part of a backup.
      </p>
      {error && <p className={styles.note}>{error.message}</p>}
      {data?.restoring && (
        <Row label="A restore is waiting" hint={`${data.restoring} replaces the databases the next time the app starts.`}>
          <button onClick={cancel}>Cancel</button>
        </Row>
      )}
      {shown.map((b) => (
        <Row key={b.name} label={when(b.createdAt)} hint={`${REASON[b.reason]} · ${megabytes(b.size)}`}>
          <button onClick={() => restore(b)}>Restore…</button>
        </Row>
      ))}
      {data && !backups.length && <p className={styles.note}>No backups yet.</p>}
      <div className={styles.row}>
        <div />
        <span className={styles.projectTools}>
          {backups.length > 5 && <button onClick={() => setAll((v) => !v)}>{all ? 'Show fewer' : `Show all ${backups.length}`}</button>}
          {window.desktop && <button onClick={() => void window.desktop!.showDataFolder('backups')}>Open folder</button>}
          <button onClick={backUp} disabled={busy}>
            {busy ? 'Backing up…' : 'Back up now'}
          </button>
        </span>
      </div>
    </Group>
  )
}

/** A theme list: all of them (and "follow the system"), or the ones of a kind. */
function ThemeSelect({ value, onChange, system, kind }: { value: string; onChange: (id: string) => void; system?: boolean; kind?: 'dark' | 'light' }) {
  const themes = useThemes().filter((t) => !kind || t.kind === kind)
  useEffect(loadUserThemes, [])
  return (
    <select className={styles.select} value={themes.some((t) => t.id === value) || value === SYSTEM ? value : ''} onChange={(e) => e.target.value && onChange(e.target.value)} aria-label="Theme">
      {system && <option value={SYSTEM}>Follow the system</option>}
      {!themes.some((t) => t.id === value) && value !== SYSTEM && <option value="">(no longer there)</option>}
      {themes.map((t) => (
        <option key={t.id} value={t.id}>
          {t.name}
          {system ? ` (${t.kind})` : ''}
        </option>
      ))}
    </select>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={styles.group}>
      <h3>{title}</h3>
      {children}
    </section>
  )
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className={styles.row}>
      <div>
        <div>{label}</div>
        {hint && <div className={styles.hint}>{hint}</div>}
      </div>
      {children}
    </div>
  )
}

function Check({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className={styles.row}>
      <div>
        <div>{label}</div>
        {hint && <div className={styles.hint}>{hint}</div>}
      </div>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  )
}
