import { useCallback, useEffect, useRef, type ReactNode } from 'react'
import styles from './Modal.module.css'

interface Props {
  title?: string
  onClose: () => void
  children: ReactNode
  /** Spotlight-style: pinned near the top, wider. */
  spotlight?: boolean
  /** A window-sized dialog that lays out its own content (no padding or title). */
  large?: boolean
  /** Extra class on the dialog, e.g. to size a large one. */
  className?: string
}

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]'

/** The dialogs and popups open, in the order they opened: Escape closes only the last (a question asked over another dialog). */
const stack: object[] = []

/** Puts the component on the stack while it is mounted; the function says whether it is the last opened. */
export function useLayer(): () => boolean {
  const me = useRef({})
  useEffect(() => {
    const token = me.current
    stack.push(token)
    return () => void stack.splice(stack.indexOf(token), 1)
  }, [])
  return useCallback(() => stack.at(-1) === me.current, [])
}

export function Modal({ title, onClose, children, spotlight, large, className }: Props) {
  const isTop = useLayer()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTop()) {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose, isTop])

  // Focus stays inside the dialog while it is open (Tab wraps round), and goes back to where it was when it closes.
  const dialog = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    const el = dialog.current!
    // Content that focuses itself (an autoFocus field) has done so already.
    if (!el.contains(document.activeElement)) el.focus()
    const onTab = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return
      const stops = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null)
      if (!stops.length) return e.preventDefault()
      const first = stops[0]!
      const last = stops.at(-1)!
      const at = document.activeElement
      if (!el.contains(at)) e.preventDefault(), first.focus()
      else if (e.shiftKey && (at === first || at === el)) e.preventDefault(), last.focus()
      else if (!e.shiftKey && at === last) e.preventDefault(), first.focus()
    }
    el.addEventListener('keydown', onTab)
    return () => {
      el.removeEventListener('keydown', onTab)
      if (before?.isConnected) before.focus()
    }
  }, [])

  return (
    <div className={`${styles.scrim} ${spotlight ? styles.top : ''}`} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`${styles.dialog} ${spotlight ? styles.wide : ''} ${large ? styles.large : ''} ${className ?? ''}`} ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}>
        {title && !large && <h2 className={styles.title}>{title}</h2>}
        {children}
      </div>
    </div>
  )
}

export function ModalActions({ children }: { children: ReactNode }) {
  return <div className={styles.actions}>{children}</div>
}
