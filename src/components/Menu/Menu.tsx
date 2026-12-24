import { Fragment, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { useLayer } from '../Modal/Modal.tsx'
import styles from './Menu.module.css'

export interface MenuItem {
  label: string
  run: () => void
  /** Its shortcut, shown at the right. */
  keys?: string
  title?: string
  danger?: boolean
}

/** A right-click menu at a point of the window: groups of items with a line between them. */
export function Menu({ at, heading, groups, onClose }: { at: { x: number; y: number }; heading?: string; groups: MenuItem[][]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const isTop = useLayer()
  const [pos, setPos] = useState({ left: at.x, top: at.y })

  // Kept inside the window.
  useLayoutEffect(() => {
    const { offsetWidth: w, offsetHeight: h } = ref.current!
    setPos({ left: Math.max(8, Math.min(at.x, window.innerWidth - w - 8)), top: Math.max(8, Math.min(at.y, window.innerHeight - h - 8)) })
  }, [at.x, at.y])

  // The arrow keys start from the menu; the focus goes back when it closes.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    ref.current!.focus()
    return () => {
      if (before?.isConnected) before.focus()
    }
  }, [])

  useEffect(() => {
    const down = (e: Event) => !ref.current?.contains(e.target as Node) && onClose()
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || !isTop()) return
      e.preventDefault()
      e.stopImmediatePropagation()
      onClose()
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('wheel', down, true)
    window.addEventListener('blur', onClose)
    window.addEventListener('resize', onClose)
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('wheel', down, true)
      window.removeEventListener('blur', onClose)
      window.removeEventListener('resize', onClose)
      window.removeEventListener('keydown', key, true)
    }
  }, [onClose, isTop])

  const onKey = (e: KeyboardEvent) => {
    // Keys pressed in the menu are not the tab's (the arrows would move what is selected behind it).
    if (!e.ctrlKey && !e.metaKey && !e.altKey) e.stopPropagation()
    const items = [...ref.current!.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    const i = items.indexOf(document.activeElement as HTMLElement)
    const to = e.key === 'ArrowDown' ? (i + 1) % items.length : e.key === 'ArrowUp' ? (i <= 0 ? items.length : i) - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : null
    if (e.key === 'Tab') {
      e.preventDefault()
      return onClose()
    }
    if (to === null) return
    e.preventDefault()
    items[to]?.focus()
  }

  return createPortal(
    <div ref={ref} className={styles.menu} style={pos} role="menu" aria-label={heading} tabIndex={-1} onKeyDown={onKey} onContextMenu={(e) => e.preventDefault()}>
      {heading && <p className={styles.heading}>{heading}</p>}
      {groups.filter((g) => g.length).map((g, n) => (
        <Fragment key={g[0]!.label}>
          {(n > 0 || heading) && <hr />}
          {g.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              tabIndex={-1}
              className={item.danger ? styles.danger : ''}
              title={item.title}
              onPointerEnter={(e) => e.currentTarget.focus({ preventScroll: true })}
              onClick={() => {
                onClose()
                item.run()
              }}
            >
              {item.label}
              {item.keys && <kbd>{item.keys}</kbd>}
            </button>
          ))}
        </Fragment>
      ))}
    </div>,
    document.body,
  )
}
