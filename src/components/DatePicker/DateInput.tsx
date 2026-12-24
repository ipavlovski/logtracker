import { useCallback, useRef, useState, type ComponentProps, type KeyboardEvent, type MouseEvent } from 'react'
import { isIsoDate, today } from '../../../shared/dates.ts'
import { useTabActive } from '../../state/tabActive.ts'
import { MonthPopup } from './MonthPopup.tsx'

type Props = Omit<ComponentProps<'input'>, 'type' | 'min' | 'max' | 'ref'> & {
  /** With a time of day too: the value is as datetime-local's. */
  withTime?: boolean
  min?: string
  max?: string
  /** The date can be left empty: the picker offers to clear it. */
  clearable?: boolean
}

/** How far from the field's right edge its calendar icon reaches, padding included (styles/global.css). */
const ICON = 28

/**
 * A date field: the browser's own, typed in part by part, with the app's calendar in place of the browser's picker.
 * It opens from the icon, or with Alt+Down, F4 or Space. A day picked there reaches `onChange` as a typed one does.
 */
export function DateInput({ withTime, clearable, onChange, onClick, onKeyDown, onBlur, ...props }: Props) {
  const ref = useRef<HTMLInputElement>(null)
  const active = useTabActive()
  const [open, setOpen] = useState<{ value: string; keyboard: boolean } | null>(null)
  // Leaving the tab the field is in closes its calendar.
  if (open && !active) setOpen(null)

  const show = (keyboard: boolean) => setOpen({ value: ref.current!.value, keyboard })
  const close = useCallback(() => {
    // From inside the calendar, the focus goes back to the field; from elsewhere it stays where it went.
    if (document.activeElement?.closest('[data-month-popup]')) ref.current?.focus()
    setOpen(null)
  }, [])

  const click = (e: MouseEvent<HTMLInputElement>) => {
    onClick?.(e)
    // Keeps the browser's picker shut.
    e.preventDefault()
    const r = e.currentTarget.getBoundingClientRect()
    const onIcon = e.clientX >= r.right - ICON && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
    if (!onIcon || props.disabled || props.readOnly) return
    if (open) close()
    else show(false)
  }
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === ' ' || e.key === 'F4' || (e.altKey && e.key === 'ArrowDown')) {
      e.preventDefault()
      if (!props.disabled && !props.readOnly) show(true)
      return
    }
    onKeyDown?.(e)
    if (e.key === 'Enter' && !e.defaultPrevented) {
      // On the icon, the browser would open its own picker: Enter only submits the form, wherever in the field it is.
      e.preventDefault()
      if (!e.ctrlKey && !e.metaKey) e.currentTarget.form?.requestSubmit()
    }
  }
  const pick = (date: string) => {
    const el = ref.current!
    const value = date && withTime ? `${date}T${el.value.slice(11) || '00:00'}` : date
    el.focus()
    setOpen(null)
    if (value === el.value) return
    // Through the element, so React sees a change made in the field.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }

  const day = open?.value.slice(0, 10) ?? ''
  const min = props.min?.slice(0, 10) || undefined
  const max = props.max?.slice(0, 10) || undefined
  const now = today()
  return (
    <>
      <input
        {...props}
        ref={ref}
        type={withTime ? 'datetime-local' : 'date'}
        aria-haspopup="dialog"
        onClick={click}
        onKeyDown={key}
        onBlur={(e) => {
          // Tabbed on to something else; a click elsewhere closes the calendar by itself.
          if (e.relatedTarget && !e.relatedTarget.closest('[data-month-popup]')) setOpen(null)
          onBlur?.(e)
        }}
        onChange={(e) => {
          const { value } = e.target
          setOpen((o) => o && { ...o, value })
          onChange?.(e)
        }}
      />
      {open && active && ref.current && (
        <MonthPopup key={String(open.keyboard)} date={isIsoDate(day) ? day : ''} anchor={ref.current} onClose={close} onPick={pick} min={min} max={max} focusDay={open.keyboard}>
          <button type="button" onClick={() => pick(now)} disabled={(!!min && now < min) || (!!max && now > max)}>
            Today
          </button>
          {clearable && (
            <button type="button" onClick={() => pick('')} disabled={!open.value}>
              Clear
            </button>
          )}
        </MonthPopup>
      )}
    </>
  )
}
