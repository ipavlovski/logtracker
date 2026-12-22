import { useEffect, useRef, useState, type ReactNode } from 'react'
import { formatJournalDate } from '../../../../shared/dates.ts'
import { HANDLERS } from '../../../../shared/logs/handlers.ts'
import { splitYearJournal, type YearJournal } from '../../../../shared/logs/yearJournal.ts'
import { api, unwrap } from '../../api.ts'
import { emitChange } from '../../state/bus.ts'
import { formatCombo, paneBindings } from '../../shortcuts.ts'
import { panesStore, setPaneOpen, type PaneId } from '../../state/panes.ts'
import { useStore } from '../../../state/store.ts'
import { openSettings, prefsStore, setPref, toggleHelp, uiStore, type SettingsSection } from '../../state/ui.ts'
import { Modal } from '../../../components/Modal/Modal.tsx'
import styles from './Settings.module.css'

// The Logs tab's settings: a section list on the left (General and one per pane), the section's settings on the right.
// (The app's own settings, theme included, are in src/components/Settings.)

const SECTIONS: { id: SettingsSection; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'canvas', label: 'Canvas' },
  { id: 'journal', label: 'Journal' },
  { id: 'tags', label: 'Tags' },
]

export function Settings() {
  const section = useStore(uiStore, (s) => s.settings)
  return section ? <SettingsWindow section={section} /> : null
}

function SettingsWindow({ section }: { section: SettingsSection }) {
  const close = () => openSettings(null)
  return (
    <Modal large className={styles.window} title="Logs settings" onClose={close}>
      <header className={styles.header}>
        <h2>Logs settings</h2>
        <button onClick={close} title="Close (Esc)" aria-label="Close">
          ✕
        </button>
      </header>
      <div className={styles.body}>
        <nav className={styles.nav} aria-label="Settings sections">
          {SECTIONS.map((s) => (
            <button key={s.id} className={s.id === section ? styles.selected : ''} onClick={() => openSettings(s.id)}>
              {s.label}
            </button>
          ))}
        </nav>
        <article className={styles.content}>
          <h1>{SECTIONS.find((s) => s.id === section)!.label}</h1>
          {section === 'general' ? <General /> : section === 'canvas' ? <Canvas /> : section === 'journal' ? <Journal /> : <Tags />}
        </article>
      </div>
    </Modal>
  )
}

function General() {
  const openHidden = useStore(prefsStore, (s) => s.openHiddenPane)
  return (
    <>
      <Group title="Panes">
        <Check
          checked={openHidden}
          onChange={(v) => setPref('openHiddenPane', v)}
          label="Open a hidden pane with its focus shortcut"
          hint={`${formatCombo('alt+2')} restores the tags pane when it is minimized. Off, it leaves the minimized pane alone.`}
        />
      </Group>
      <Group title="Keyboard">
        <Row label="The Logs tab's keyboard shortcuts" hint={formatCombo('shift+?')}>
          <button
            onClick={() => {
              openSettings(null)
              toggleHelp(true)
            }}
          >
            Show all
          </button>
        </Row>
      </Group>
      <Group title="Data">
        <Row label="Export the logs" hint="Entries, bookmarks, media. An export can be imported while the logs are empty, e.g. on another computer.">
          <DataExport />
        </Row>
        {window.desktop && (
          <Row label="Import an export" hint="Only while the logs are empty. The app restarts into it.">
            <button onClick={() => void window.desktop!.importLogs()}>Import…</button>
          </Row>
        )}
      </Group>
      <Group title="Notes kept in a text file">
        <YearImport />
      </Group>
    </>
  )
}

const plural = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`

/**
 * A journal kept as one text file per year becomes the days' notes: the file is split here (shared/logs/yearJournal.ts)
 * and shown as a summary first; nothing is written until Import.
 */
function YearImport() {
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<{ name: string; journal: YearJournal } | null>(null)
  const [overwrite, setOverwrite] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState('')

  const pick = async (f: File | undefined) => {
    if (!f) return
    setResult('')
    setFile({ name: f.name, journal: splitYearJournal(await f.text()) })
  }
  const run = () => {
    if (!file) return
    setBusy(true)
    unwrap(api['day-notes'].import.$post({ json: { days: file.journal.days.map(({ date, content }) => ({ date, content })), overwrite } }))
      .then(
        (r) => {
          setResult(
            [
              `Imported ${plural(r.imported, 'day')} from ${file.name}.`,
              r.unchanged ? `${plural(r.unchanged, 'day')} had this text already.` : '',
              r.skipped.length ? `Kept the notes ${plural(r.skipped.length, 'day')} already had: ${r.skipped.join(', ')}.` : '',
            ]
              .filter(Boolean)
              .join(' '),
          )
          setFile(null)
          emitChange()
        },
        (err: Error) => setResult(`Not imported: ${err.message}`),
      )
      .finally(() => setBusy(false))
  }

  const days = file?.journal.days ?? []
  const twice = days.filter((d) => d.sections > 1)
  const loose = file?.journal.loose ?? []
  return (
    <>
      <Row label="Import a year's journal file" hint="A text file where each day starts with a line of dashes and, under it, the date (“Sep 1, 2026”). Each day's text becomes that day's notes; the file is not changed.">
        <button onClick={() => input.current?.click()}>Choose a file…</button>
        <input
          ref={input}
          type="file"
          accept=".md,.txt,text/plain,text/markdown"
          hidden
          onChange={(e) => {
            void pick(e.target.files?.[0])
            e.target.value = ''
          }}
        />
      </Row>
      {file && (
        <div className={styles.importPlan}>
          {days.length ? (
            <>
              <p>
                <b>{file.name}</b>: {plural(days.length, 'day')} with text, {formatJournalDate(days[0]!.date)} to {formatJournalDate(days.at(-1)!.date)}.
              </p>
              {twice.length > 0 && (
                <p>
                  {plural(twice.length, 'date')} appear{twice.length === 1 ? 's' : ''} more than once; their texts are joined: {twice.map((d) => d.date).join(', ')}.
                </p>
              )}
              {loose.length > 0 && (
                <p>
                  {plural(loose.length, 'line')} read{loose.length === 1 ? 's' : ''} as a date but {loose.length === 1 ? 'has' : 'have'} no line of dashes above, so {loose.length === 1 ? 'it stays' : 'they stay'} inside the day
                  before: {loose.map((l) => `line ${l.line} “${l.text}”`).join(', ')}. To make one a day of its own, add the dashes in the file and choose it again.
                </p>
              )}
              {file.journal.preface && <p>The text above the first day is left out.</p>}
              <label className={styles.importCheck}>
                <input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />
                Replace the notes a day already has (otherwise those days are skipped)
              </label>
              <div className={styles.importActions}>
                <button onClick={run} disabled={busy}>
                  {busy ? 'Importing…' : `Import ${plural(days.length, 'day')}`}
                </button>
                <button onClick={() => setFile(null)} disabled={busy}>
                  Cancel
                </button>
              </div>
            </>
          ) : (
            <p>
              <b>{file.name}</b>: no days found. Each day needs a line of at least ten dashes with the date on the line under it.
            </p>
          )}
        </div>
      )}
      {result && <p className={styles.note}>{result}</p>}
    </>
  )
}

const PHASES = { tables: 'Exporting entries', assets: 'Exporting media' }

/** Browser: plain downloads. Desktop app: a save dialog, with progress (the logs with their media are many GB). */
function DataExport() {
  const desktop = window.desktop
  const [status, setStatus] = useState('')
  useEffect(() => desktop?.onProgress((p) => setStatus(`${PHASES[p.phase]}… ${p.done.toLocaleString()} / ${p.total.toLocaleString()}`)), [desktop])

  if (!desktop)
    return (
      <div className={styles.buttons}>
        <a href="/api/logs/export" download>
          Everything
        </a>
        <a href="/api/logs/export?assets=0" download>
          Without media
        </a>
      </div>
    )

  const run = async (opts: { assets: boolean }) => {
    setStatus('')
    const r = await desktop.exportData(opts)
    setStatus(r.ok ? 'Export written.' : (r.error ?? ''))
  }
  return (
    <div className={styles.buttons}>
      <button onClick={() => run({ assets: true })}>Everything…</button>
      <button onClick={() => run({ assets: false })}>Without media…</button>
      {status && <span className={styles.hint}>{status}</span>}
    </div>
  )
}

function Canvas() {
  return (
    <>
      <p className={styles.note}>The canvas shows days: Today, the days pinned (double-click the preview day tab, or Ctrl+click a date), and the day opened last.</p>
      <Shortcuts pane="canvas" />
    </>
  )
}

function Journal() {
  return (
    <>
      <p className={styles.note}>Today is the canvas’s first tab, which is always there.</p>
      <Extension />
      <Shortcuts pane="journal" />
    </>
  )
}

function Tags() {
  const showArchived = useStore(prefsStore, (s) => s.showArchived)
  const includeSub = useStore(prefsStore, (s) => s.includeSubtags)
  return (
    <>
      <Group title="Pane">
        <PaneToggle pane="tags" label="Show the tags pane" />
      </Group>
      <Group title="Tag views">
        <Check checked={showArchived} onChange={(v) => setPref('showArchived', v)} label="Show archived entries and nodes" hint="Greyed out, in the tag tree and tag views." />
        <Check checked={includeSub} onChange={(v) => setPref('includeSubtags', v)} label="Include sub-tags" hint="A tag view also lists the entries of its sub-tags." />
      </Group>
      <Shortcuts pane="tags" />
    </>
  )
}

/** What the Chrome extension's captures become: an entry of today, by the handler of the page's site. */
function Extension() {
  return (
    <Group title="Browser extension">
      <p className={styles.note}>
        A page bookmarked with the Logcadence extension becomes an entry of today: its title links to the page, its first node holds the screenshot. Capturing
        it again adds the new screenshot to the same entry.
      </p>
      <ul className={styles.tabList}>
        {HANDLERS.map((h) => (
          <li key={h.id}>
            <label>
              <span>
                <b>{h.name}</b> <span className={styles.hint}>{h.domains.join(', ')}</span>
                <span className={styles.hint}>{h.about}</span>
                <span className={styles.hint}>{h.capture}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    </Group>
  )
}

function PaneToggle({ pane, label }: { pane: PaneId; label: string }) {
  const open = useStore(panesStore, (s) => s.open[pane])
  return <Check checked={open} onChange={(v) => setPaneOpen(pane, v)} label={label} hint="Hidden, it shrinks to its tab bar." />
}

function Shortcuts({ pane }: { pane: PaneId | 'journal' }) {
  return (
    <Group title="Keyboard shortcuts">
      {paneBindings(pane).map((b) => (
        <div key={b.label} className={styles.keyRow}>
          <span>{b.label}</span>
          <span>
            {b.keys.map((k) => (
              <kbd key={k}>{formatCombo(k)}</kbd>
            ))}
          </span>
        </div>
      ))}
    </Group>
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
