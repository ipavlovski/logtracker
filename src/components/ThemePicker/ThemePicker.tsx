import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../../state/store.ts'
import { openThemes, prefsStore, uiStore } from '../../state/ui.ts'
import { chooseTheme, loadUserThemes, previewTheme, SYSTEM, useThemes } from '../../themes/state.ts'
import type { Theme } from '../../themes/themes.ts'
import { Modal } from '../Modal/Modal.tsx'
import styles from './ThemePicker.module.css'

// The theme picker (Ctrl+Shift+T, or Settings → Appearance): type to filter, ↑/↓ to try a theme on the whole app as
// you go, Enter to keep it, Esc to go back to the one you had.

export function ThemePicker() {
  const open = useStore(uiStore, (s) => s.themes)
  return open ? <Picker /> : null
}

type Row = { id: string; name: string; note: string; theme?: Theme }

function Picker() {
  const themes = useThemes()
  const chosen = useStore(prefsStore, (s) => s.theme)
  const [q, setQ] = useState('')
  const rows = useMemo(() => {
    const all: Row[] = [
      { id: SYSTEM, name: 'Follow the system', note: 'dark or light with Windows' },
      ...themes.map((t) => ({ id: t.id, name: t.name, note: `${t.kind}${t.user ? ' · yours' : ''}`, theme: t })),
    ]
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    return all.filter((r) => words.every((w) => `${r.name} ${r.note}`.toLowerCase().includes(w)))
  }, [themes, q])
  const [at, setAt] = useState(() => Math.max(0, rows.findIndex((r) => r.id === chosen)))
  const row = rows[Math.min(at, rows.length - 1)]
  const list = useRef<HTMLUListElement>(null)

  // Themes saved to the folder since the app started show up when the picker opens.
  useEffect(loadUserThemes, [])
  // The highlighted theme is tried on right away; closing without choosing puts the chosen one back.
  useEffect(() => previewTheme(row?.id ?? null), [row?.id])
  useEffect(() => () => previewTheme(null), [])
  // In braces: scrollIntoView returns a promise in newer Chromium, and an effect may only return its cleanup.
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [row?.id])

  const close = () => openThemes(false)
  const keep = (id: string) => {
    chooseTheme(id)
    close()
  }

  return (
    <Modal spotlight title="Theme" onClose={close}>
      <input
        className={styles.input}
        autoFocus
        value={q}
        placeholder="Theme: ↑ ↓ to try, Enter to keep, Esc to cancel"
        aria-label="Filter themes"
        onChange={(e) => {
          setQ(e.target.value)
          setAt(0)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            if (rows.length) setAt((i) => (Math.min(i, rows.length - 1) + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length)
          } else if (e.key === 'Enter' && row) keep(row.id)
        }}
      />
      <ul ref={list} className={styles.list} role="listbox" aria-label="Themes">
        {rows.map((r, i) => (
          <li key={r.id} role="option" aria-selected={r === row} className={r === row ? styles.on : ''} onMouseMove={() => at !== i && setAt(i)} onClick={() => keep(r.id)}>
            <span className={styles.swatch} aria-hidden>
              {r.theme ? [r.theme.colors.bg, r.theme.colors.surface, r.theme.colors.text, r.theme.colors.accent, r.theme.colors.tag].map((c, k) => <i key={k} style={{ background: c }} />) : <b>auto</b>}
            </span>
            <span className={styles.name}>{r.name}</span>
            <span className={styles.note}>
              {r.note}
              {r.id === chosen ? ' · current' : ''}
            </span>
          </li>
        ))}
        {!rows.length && <li className={styles.none}>No theme matches “{q}”.</li>}
      </ul>
    </Modal>
  )
}
