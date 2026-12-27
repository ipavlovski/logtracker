import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { cleanProject, PROJECT_SEP, projectLevels } from '../../../../shared/logs/projects.ts'
import { openQuery } from '../../state/panes.ts'
import { useProjects } from '../../state/projects.ts'
import { ConfirmNew } from '../ConfirmNew/ConfirmNew.tsx'
import styles from './ProjectInput.module.css'

interface Props {
  value: string | null
  onChange: (project: string | null) => void
  className?: string
  placeholder?: string
  /** A form's field: the value is the text as it is typed (the form asks about a new project when it is sent).
   *  Otherwise (an entry's line) the name is given when it's done: on Enter, on leaving, or picked from the list. */
  live?: boolean
  autoFocus?: boolean
  onFocus?: () => void
  /** A click on a level of the label, instead of opening the project in the tags pane. */
  onOpen?: (path: string) => void
}

export { cleanProject }

/** No project has this path yet (in any case), nor has one under it. */
export const isNewProject = (projects: { name: string }[], name: string) => !projects.some((p) => p.name.toLowerCase() === name.toLowerCase())

/** Projects with the typed text in their name: the ones that start with it first, then by name. */
function suggest(projects: { name: string }[], text: string, limit: number): string[] {
  const q = cleanProject(text).toLowerCase()
  const starts = (n: string) => (n.toLowerCase().startsWith(q) ? 0 : 1)
  return projects
    .map((p) => p.name)
    .filter((n) => n.toLowerCase().includes(q) && n !== text)
    .sort((a, b) => starts(a) - starts(b))
    .slice(0, limit)
}

/**
 * The entry's project: a name, typed or picked from the ones in use. They are suggested while typing, as tags are: the
 * rest of the best match shows faint after the caret (Tab, or → at the end, takes it), ↑/↓ and Enter pick from the list.
 * A project is a path ("tidewater/quote-request"). In an entry's line it is a label: a click on a level opens
 * everything of that project and its sub-projects in the tags pane, its × takes it
 * off the entry, and then another can be typed; a name no project has yet is asked about first (a no leaves it in the field, to be corrected).
 */
export function ProjectInput({ value, onChange, className, placeholder = 'project', live, autoFocus, onFocus, onOpen }: Props) {
  const projects = useProjects()
  // What is being typed in an entry's line; null while nothing is.
  const [draft, setDraft] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  // Highlighted suggestion; -1 = none (Enter takes the typed text).
  const [sel, setSel] = useState(-1)
  // A new project's name, waiting for a yes.
  const [asking, setAsking] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const text = live ? (value ?? '') : (draft ?? '')
  const suggestions = useMemo(() => (open ? suggest(projects, text, 8) : []), [open, projects, text])
  const top = suggestions[Math.max(sel, 0)]
  const ghost = top && text && top.toLowerCase().startsWith(text.toLowerCase()) ? top.slice(text.length) : ''

  const type = (next: string) => {
    setSel(-1)
    if (live) onChange(next || null)
    else setDraft(next)
  }
  /** An entry's line: the name is done. */
  const commit = (raw: string) => {
    if (asking) return
    const name = cleanProject(raw)
    const known = projects.find((p) => p.name.toLowerCase() === name.toLowerCase())?.name
    if (name && !known) return setAsking(name)
    setDraft(null)
    if ((known ?? null) !== value) onChange(known ?? null)
  }
  const pick = (name: string) => {
    setSel(-1)
    setOpen(false)
    if (live) onChange(name)
    else commit(name)
  }

  const keyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const atEnd = e.currentTarget.selectionStart === text.length
    if (e.key === 'ArrowDown' && suggestions.length) {
      e.preventDefault()
      setOpen(true)
      setSel((s) => (s + 1) % suggestions.length)
    } else if (e.key === 'ArrowUp' && suggestions.length) {
      e.preventDefault()
      setSel((s) => (s <= 0 ? suggestions.length : s) - 1)
    } else if (e.key === 'Enter' && !(e.ctrlKey || e.metaKey)) {
      const chosen = suggestions[sel]
      // In a form, Enter with nothing highlighted is the form's.
      if (!chosen && live) return
      e.preventDefault()
      if (chosen) pick(chosen)
      else commit(text)
    } else if ((e.key === 'Tab' || (e.key === 'ArrowRight' && atEnd)) && ghost) {
      e.preventDefault()
      type(top!)
    } else if (e.key === 'Escape' && !live) {
      e.stopPropagation()
      setDraft(null)
      e.currentTarget.blur()
    }
  }

  if (!live && value && draft === null)
    return (
      <span className={`${styles.chip} ${className ?? ''}`}>
        <ProjectPath path={value} className={styles.label} onOpen={onOpen} />
        <button className={styles.remove} title="No project" aria-label={`Remove the project ${value}`} onClick={() => onChange(null)}>
          ×
        </button>
      </span>
    )

  const input = (
    <input
      ref={inputRef}
      className={live ? className : undefined}
      value={text}
      placeholder={placeholder}
      aria-label="Project"
      title={live ? undefined : 'No project (type one)'}
      autoFocus={autoFocus}
      spellCheck={false}
      autoComplete="off"
      onFocus={() => {
        setOpen(true)
        onFocus?.()
      }}
      onChange={(e) => {
        setOpen(true)
        type(e.target.value)
      }}
      onBlur={() => {
        setOpen(false)
        setSel(-1)
        if (!live && draft !== null) commit(draft)
      }}
      onKeyDown={keyDown}
    />
  )
  const extras = (
    <>
      {ghost && (
        <span className={styles.ghost} aria-hidden>
          <span className={styles.typed}>{text}</span>
          {ghost}
        </span>
      )}
      {suggestions.length > 0 && (
        <ul className={styles.suggest} role="listbox" aria-label="Projects">
          {suggestions.map((name, i) => (
            <li key={name}>
              <button
                type="button"
                tabIndex={-1}
                className={`${styles.option} ${i === sel ? styles.selected : ''}`}
                onMouseDown={(e) => {
                  e.preventDefault()
                  pick(name)
                }}
                onMouseEnter={() => setSel(i)}
              >
                {name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  )

  if (live)
    return (
      <span className={styles.field}>
        {input}
        {extras}
      </span>
    )
  // No project: a place to type one, as wide as what is typed (the hidden copy of the text gives the width).
  return (
    <span className={`${styles.chip} ${styles.none} ${className ?? ''}`}>
      <span className={styles.sizer} aria-hidden>
        {text ? text + ghost : placeholder}
      </span>
      {input}
      {extras}
      {asking && (
        <ConfirmNew
          kind="project"
          name={asking}
          onYes={() => {
            setAsking(null)
            setDraft(null)
            onChange(asking)
          }}
          onNo={() => {
            // The name stays as typed, with the caret back in it: a slip is corrected, not typed again.
            setAsking(null)
            requestAnimationFrame(() => inputRef.current?.focus())
          }}
        />
      )}
    </span>
  )
}

/**
 * A project's path, each level a link to that project (with its sub-projects) in the tags pane: in
 * "tidewater/quote-request", "tidewater" opens the whole project and "quote-request" that part of it.
 */
export function ProjectPath({ path, className, onOpen }: { path: string; className?: string; onOpen?: (path: string) => void }) {
  return (
    <span className={`${styles.path} ${className ?? ''}`}>
      {projectLevels(path).map((level, i) => (
        <span key={level.path}>
          {i > 0 && <span className={styles.sep}>{PROJECT_SEP}</span>}
          <button
            type="button"
            title={`Project: ${level.path} · click to ${onOpen ? 'show only it' : 'open'}`}
            onClick={(e) => {
              e.stopPropagation()
              if (onOpen) onOpen(level.path)
              else openQuery({ project: level.path }, { newTab: e.ctrlKey || e.metaKey })
            }}
          >
            {level.name}
          </button>
        </span>
      ))}
    </span>
  )
}
