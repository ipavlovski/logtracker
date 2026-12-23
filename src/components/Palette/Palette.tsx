import { useEffect, useMemo, useRef, useState } from 'react'
import { formatJournalDate, toIsoDate } from '../../../shared/dates.ts'
import { KIND_LABELS } from '../../../shared/taxonomy.ts'
import type { SearchResult } from '../../../shared/types.ts'
import { api, unwrap } from '../../api.ts'
import { useDebounced, useFetch } from '../../hooks/useFetch.ts'
import { openDate } from '../../logs/state/panes.ts'
import { openDay } from '../../state/day.ts'
import { redo, undo } from '../../state/history.ts'
import { useStore } from '../../state/store.ts'
import { openPalette, openSettings, openShortcuts, openTab, openThemes, TAB_TITLES, TABS, uiStore, type TabId } from '../../state/ui.ts'
import { Modal } from '../Modal/Modal.tsx'
import picker from '../ThemePicker/ThemePicker.module.css'
import styles from './Palette.module.css'

// The command palette (Ctrl+Shift+P): type to go to a tab or run a command, and, from two letters on, to search
// everything the app holds: entries of the Logs, tasks, events, transactions, messages, pages, videos, AI chats,
// places. ↑/↓ and Enter, or a click; a result opens in its tab, on its day where the tab shows days.

export function Palette() {
  const open = useStore(uiStore, (s) => s.palette)
  return open ? <Box /> : null
}

interface Row {
  key: string
  title: string
  note: string
  sub?: string
  run: () => void
}

const TAB_OF: Record<SearchResult['kind'], TabId> = {
  entry: 'logs',
  task: 'tasks',
  note: 'tasks',
  checklist: 'dashboard',
  event: 'calendar',
  transaction: 'finance',
  message: 'comms',
  web: 'digital',
  youtube: 'digital',
  ai: 'digital',
  trip: 'map',
  place: 'map',
}
/** Tabs that show one day, picked with the app's day. */
const BY_DAY = new Set<TabId>(['digital', 'map', 'activity'])

function openResult(r: SearchResult) {
  const tab = TAB_OF[r.kind]
  const day = r.date ?? (r.at != null ? toIsoDate(new Date(r.at)) : null)
  if (r.kind === 'entry' && day) {
    openTab('logs')
    openDate(day, { focus: true })
  } else if (day && BY_DAY.has(tab) && r.kind !== 'place') openDay(day, tab)
  else openTab(tab)
}

const kindLabel = (k: SearchResult['kind']) => (k === 'entry' ? 'Logs' : KIND_LABELS[k])

function Box() {
  const [q, setQ] = useState('')
  const [at, setAt] = useState(0)
  const asked = useDebounced(q.trim(), 180)
  const search = useFetch(`palette|${asked}`, (signal) => (asked.length < 2 ? Promise.resolve({ results: [] as SearchResult[] }) : unwrap(api.search.$get({ query: { q: asked } }, { init: { signal } }))))
  const close = () => openPalette(false)

  const commands = useMemo<Row[]>(
    () => [
      ...TABS.map((t, i) => ({ key: `tab:${t}`, title: `Go to ${TAB_TITLES[t]}`, note: `Ctrl+${i}`, run: () => openTab(t) })),
      { key: 'settings', title: 'Settings', note: 'Ctrl+,', run: () => openSettings(true) },
      { key: 'themes', title: 'Change the theme…', note: 'Ctrl+Shift+T', run: () => openThemes(true) },
      { key: 'shortcuts', title: 'Keyboard shortcuts', note: 'Ctrl+/', run: () => openShortcuts(true) },
      { key: 'undo', title: 'Undo in this tab', note: 'Ctrl+Z', run: () => void undo() },
      { key: 'redo', title: 'Redo in this tab', note: 'Ctrl+Shift+Z', run: () => void redo() },
      { key: 'today', title: 'Today in Activity and Map', note: 'day', run: () => openDay(toIsoDate(new Date()), 'activity') },
    ],
    [],
  )
  const rows = useMemo<Row[]>(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    const cmds = commands.filter((c) => words.every((w) => c.title.toLowerCase().includes(w)))
    // Results of the text as it is now only: not those of what was typed a moment ago.
    const found = asked === q.trim() ? (search.data?.results ?? []) : []
    return [
      ...cmds,
      ...found.map((r) => ({
        key: `${r.kind}:${r.id}`,
        title: r.title || '(untitled)',
        sub: r.sub,
        note: `${kindLabel(r.kind)}${r.at != null ? ` · ${formatJournalDate(r.date ?? toIsoDate(new Date(r.at)))}` : ''}`,
        run: () => openResult(r),
      })),
    ]
  }, [q, asked, commands, search.data])
  const row = rows[Math.min(at, rows.length - 1)]
  const list = useRef<HTMLUListElement>(null)
  // In braces: scrollIntoView returns a promise in newer Chromium, and an effect may only return its cleanup.
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [row?.key])
  const run = (r: Row) => {
    close()
    r.run()
  }
  const searching = q.trim().length >= 2 && (asked !== q.trim() || search.loading)

  return (
    <Modal spotlight title="Command palette" onClose={close}>
      <input
        className={picker.input}
        autoFocus
        value={q}
        placeholder="Go to a tab, run a command, or search everything…"
        aria-label="Command or search"
        onChange={(e) => {
          setQ(e.target.value)
          setAt(0)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            if (rows.length) setAt((i) => (Math.min(i, rows.length - 1) + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length)
          } else if (e.key === 'Enter' && row) run(row)
        }}
      />
      <ul ref={list} className={picker.list} role="listbox" aria-label="Commands and results">
        {rows.map((r, i) => (
          <li key={r.key} role="option" aria-selected={r === row} className={r === row ? picker.on : ''} onMouseMove={() => at !== i && setAt(i)} onClick={() => run(r)}>
            <span className={styles.text}>
              <span className={styles.title}>{r.title}</span>
              {r.sub && <span className={styles.sub}>{r.sub}</span>}
            </span>
            <span className={picker.note}>{r.note}</span>
          </li>
        ))}
        {!rows.length && <li className={picker.none}>{searching ? 'Searching…' : `Nothing matches “${q}”.`}</li>}
        {rows.length > 0 && searching && <li className={picker.none}>Searching…</li>}
      </ul>
    </Modal>
  )
}
