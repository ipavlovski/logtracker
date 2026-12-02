import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { ProjectDTO } from '../../../shared/types.ts'
import { projectColor, useProjects } from '../../state/projects.ts'
import styles from './Projects.module.css'

// Picking a project: a select for forms (ProjectSelect) and, for rows of a table, a tag that turns into one when
// clicked (ProjectTag), so long lists don't carry a select per row.

/** Active projects, plus the current one if it is archived. */
const choices = (list: ProjectDTO[], value: string | null) => list.filter((p) => !p.archived || p.id === value)

export function ProjectSelect({ value, onChange, label = 'Project', none = 'No project', className }: { value: string | null; onChange: (id: string | null) => void; label?: string; none?: string; className?: string }) {
  const projects = useProjects()
  const p = projects.find((x) => x.id === value)
  return (
    <select className={`${styles.select} ${className ?? ''}`} style={{ '--c': projectColor(p, projects) } as CSSProperties} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} aria-label={label}>
      <option value="">{none}</option>
      {choices(projects, value).map((x) => (
        <option key={x.id} value={x.id}>
          {x.title}
        </option>
      ))}
    </select>
  )
}

/** A project's name with its colour; click to change it. Untagged, it shows a faint "+ project" (on row hover). */
export function ProjectTag({ value, onChange, always }: { value: string | null; onChange: (id: string | null) => void; /** Show "+ project" without hovering. */ always?: boolean }) {
  const projects = useProjects()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLSelectElement>(null)
  useEffect(() => {
    if (!open) return
    ref.current?.focus()
    try {
      ref.current?.showPicker()
    } catch {
      // no picker API (or no user activation): the focused select opens on the next click
    }
  }, [open])
  const p = projects.find((x) => x.id === value)

  if (open)
    return (
      <select
        ref={ref}
        className={styles.select}
        value={value ?? ''}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => {
          setOpen(false)
          const next = e.target.value || null
          if (next !== value) onChange(next)
        }}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setOpen(false))}
        aria-label="Project"
      >
        <option value="">No project</option>
        {choices(projects, value).map((x) => (
          <option key={x.id} value={x.id}>
            {x.title}
          </option>
        ))}
      </select>
    )
  return (
    <button
      className={`${styles.tag} ${p ? '' : always ? styles.unsetShown : styles.unset}`}
      style={{ '--c': projectColor(p, projects) } as CSSProperties}
      onClick={(e) => {
        e.stopPropagation()
        setOpen(true)
      }}
      title={p ? `Project: ${p.title} (click to change)` : 'Tag with a project'}
    >
      {p ? (
        <>
          <i />
          {p.title}
        </>
      ) : (
        '+ project'
      )}
    </button>
  )
}

/** A project's colour swatch and name, read-only (headings, legends). */
export function ProjectLabel({ project, list }: { project: ProjectDTO | undefined; list: ProjectDTO[] }) {
  return (
    <span className={styles.label} style={{ '--c': projectColor(project, list) } as CSSProperties}>
      <i />
      {project?.title ?? 'No project'}
    </span>
  )
}
