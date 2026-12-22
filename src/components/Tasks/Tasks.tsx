import { useEffect, useRef, useState, type ClipboardEvent, type CSSProperties, type KeyboardEvent } from 'react'
import { formatJournalDate, shiftDate, today, toIsoDate, weekday } from '../../../shared/dates.ts'
import type { ProjectDTO, TaskDTO, TaskMediaDTO } from '../../../shared/types.ts'
import { api, unwrap } from '../../api.ts'
import { useFetch } from '../../hooks/useFetch.ts'
import { emitChange, useRevision } from '../../state/bus.ts'
import { projectColor, useProjects } from '../../state/projects.ts'
import { useTabActive } from '../../state/tabActive.ts'
import { inform, notify } from '../../state/ui.ts'
import { ProjectSelect, ProjectTag } from '../Projects/ProjectTag.tsx'
import tab from '../Tab/Tab.module.css'
import { NewTask, type Draft } from './NewTask.tsx'
import { MediaStrip, readClipboard, uploadMedia } from './TaskMedia.tsx'
import styles from './Tasks.module.css'

// The Tasks tab: every task as its own card, under a heading per day it was added (newest day first; within a day, in
// the order they were added). Each card carries its project's tag (click to move it to another). Typing edits a task
// (saved when the caret leaves it); Enter adds another in the same project, Backspace on an empty task deletes it, a
// click on the bullet ticks it. The "progress" line at the bottom logs a note for today on a project (the Dashboard's
// Progress card shows notes with the tasks ticked). Projects are managed in Settings → Projects.
// "+ task", or pasting anywhere in the tab outside a text box, opens the new-task composer (NewTask.tsx): pasted text
// and pictures or videos fill it, and its project can be a new one. Pasting a picture into a task attaches it there.

const fail = (err: Error) => notify(err.message)

const dayOf = (ms: number) => toIsoDate(new Date(ms))

function dayHeading(day: string): string {
  const now = today()
  if (day === now) return 'Today'
  if (day === shiftDate(now, -1)) return 'Yesterday'
  return `${weekday(day)} · ${formatJournalDate(day)}`
}

export function Tasks() {
  const tabActive = useTabActive()
  const rev = useRevision('tasks')
  const [showDone, setShowDone] = useState(true)
  const [showArchived, setShowArchived] = useState(false)
  const [focusId, setFocusId] = useState<string | null>(null)
  const [local, setLocal] = useState<TaskDTO[] | null>(null)
  const { data, error } = useFetch(`tasks|${rev}`, async (signal) => {
    const [p, t] = await Promise.all([unwrap(api.projects.$get({}, { init: { signal } })), unwrap(api.tasks.$get({ query: {} }, { init: { signal } }))])
    return { projects: p.projects, tasks: t.tasks }
  })
  // Edits apply here at once and are saved in the background; a refetch replaces them.
  useEffect(() => setLocal(data?.tasks ?? null), [data])
  const tasks = local ?? []

  const patch = (id: string, p: Partial<TaskDTO>) => {
    setLocal((l) => l?.map((t) => (t.id === id ? { ...t, ...p } : t)) ?? null)
    unwrap(api.tasks[':id'].$patch({ param: { id }, json: p })).then(() => emitChange('tasks'), fail)
  }
  const add = async (projectId: string) => {
    try {
      const t = await unwrap(api.tasks.$post({ json: { projectId, text: '' } }))
      setLocal((l) => [...(l ?? []), t])
      setFocusId(t.id)
      emitChange('tasks')
    } catch (err) {
      fail(err as Error)
    }
  }
  const remove = (t: TaskDTO, focusPrev: boolean) => {
    const prev = shown[shown.findIndex((x) => x.id === t.id) - 1]
    setLocal((l) => l?.filter((x) => x.id !== t.id) ?? null)
    if (focusPrev && prev) setFocusId(prev.id)
    unwrap(api.tasks[':id'].$delete({ param: { id: t.id } })).then(() => emitChange('tasks'), fail)
  }

  const removeMedia = (m: TaskMediaDTO) => {
    if (!confirm(`Remove ${m.name} from the task?`)) return
    setLocal((l) => l?.map((t) => (t.id === m.taskId ? { ...t, media: t.media.filter((x) => x.id !== m.id) } : t)) ?? null)
    unwrap(api.tasks.media[':mediaId'].$delete({ param: { mediaId: m.id } })).then(() => emitChange('tasks'), fail)
  }
  const attach = (taskId: string, files: File[]) =>
    uploadMedia(taskId, files).then(
      () => emitChange('tasks'),
      (err: Error) => (fail(err), emitChange('tasks')),
    )

  // The new-task composer, and a paste outside any text box opening it with what was pasted.
  const [draft, setDraft] = useState<Draft | null>(null)
  const composing = draft !== null
  useEffect(() => {
    if (composing || !tabActive) return
    const onPaste = (e: globalThis.ClipboardEvent) => {
      const t = e.target as HTMLElement | null
      // Not while typing, nor under a dialog (Settings, a picture viewer).
      if (t?.closest('input, textarea, select, [contenteditable="true"]') || document.querySelector('[role="dialog"]')) return
      const clip = readClipboard(e.clipboardData)
      if (clip.refused.length) notify(`Not a picture or a video: ${clip.refused.join(', ')}`)
      if (!clip.files.length && !clip.text.trim()) return
      e.preventDefault()
      setDraft({ text: clip.text, files: clip.files })
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [composing, tabActive])

  const projects = data?.projects ?? []
  const archived = new Set(projects.filter((p) => p.archived).map((p) => p.id))
  // Oldest first, as the server sends them; a task added here goes last.
  const shown = tasks.filter((t) => (showDone || !t.done) && (showArchived || !archived.has(t.projectId)))
  const days = new Map<string, TaskDTO[]>()
  for (const t of shown) {
    const d = dayOf(t.createdAt)
    days.set(d, [...(days.get(d) ?? []), t])
  }
  const open = tasks.filter((t) => !t.done && !archived.has(t.projectId)).length

  return (
    <div className={tab.frame}>
      <header className={tab.header}>
        <h2>Tasks</h2>
        {data && <span className={tab.muted}>{open} open</span>}
        <span className={tab.spacer} />
        <button className={showDone ? tab.on : ''} onClick={() => setShowDone((v) => !v)} title="Show ticked tasks">
          done
        </button>
        <button className={showArchived ? tab.on : ''} onClick={() => setShowArchived((v) => !v)} title="Show tasks of archived projects">
          archived
        </button>
        <button className={tab.primary} onClick={() => setDraft({ text: '', files: [] })} title="New task (or paste text, a screenshot or a video into the tab)">
          + task
        </button>
      </header>
      <div className={tab.body}>
        {error && <p className={tab.error}>{error.message}</p>}
        {data && !shown.length && (
          <p className={tab.empty}>No tasks yet. Click + task, or paste text, a screenshot, a GIF or a video here, to add one: each task is tagged with a project, and a new one can be made as you add the task. Ticking tasks (and progress notes) shows on the Dashboard’s Progress card.</p>
        )}
        {[...days.keys()].reverse().map((day) => (
          <section key={day} className={styles.day}>
            <h3 className={styles.divider}>
              <span>{dayHeading(day)}</span>
            </h3>
            <ul className={styles.tasks}>
              {days.get(day)!.map((t) => (
                <TaskCard
                  key={t.id}
                  task={t}
                  projects={projects}
                  focus={focusId === t.id}
                  onFocused={() => setFocusId(null)}
                  onAdd={add}
                  onPatch={patch}
                  onRemove={remove}
                  onAttach={attach}
                  onRemoveMedia={removeMedia}
                />
              ))}
            </ul>
          </section>
        ))}
        {data && projects.some((p) => !p.archived) && <ProgressNote />}
      </div>
      {draft && data && <NewTask projects={projects} draft={draft} onClose={() => setDraft(null)} />}
    </div>
  )
}

interface CardProps {
  task: TaskDTO
  projects: ProjectDTO[]
  focus: boolean
  onFocused: () => void
  onAdd: (projectId: string) => void
  onPatch: (id: string, p: Partial<TaskDTO>) => void
  onRemove: (t: TaskDTO, focusPrev: boolean) => void
  onAttach: (taskId: string, files: File[]) => void
  onRemoveMedia: (m: TaskMediaDTO) => void
}

function TaskCard({ task, projects, focus, onFocused, onAdd, onPatch, onRemove, onAttach, onRemoveMedia }: CardProps) {
  const ref = useRef<HTMLInputElement>(null)
  const [text, setText] = useState(task.text)
  useEffect(() => setText(task.text), [task.text])
  useEffect(() => {
    if (!focus) return
    ref.current?.focus()
    onFocused()
  }, [focus, onFocused])

  const commit = () => text !== task.text && onPatch(task.id, { text })
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      commit()
      onAdd(task.projectId)
    } else if (e.key === 'Backspace' && !text && !task.media.length) {
      e.preventDefault()
      onRemove(task, true)
    } else if (e.key === 'Escape') ref.current?.blur()
  }
  // Pictures and videos pasted into a task are attached to it; text is typed in as usual.
  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const clip = readClipboard(e.clipboardData)
    if (clip.refused.length) notify(`Not a picture or a video: ${clip.refused.join(', ')}`)
    if (!clip.files.length) return
    e.preventDefault()
    onAttach(task.id, clip.files)
  }
  const del = () => (text || task.media.length ? confirm(`Delete “${text || 'this task'}”?`) : true) && onRemove(task, false)
  const project = projects.find((p) => p.id === task.projectId)

  return (
    <li className={`${styles.task} ${task.done ? styles.done : ''}`} style={{ '--c': projectColor(project, projects) } as CSSProperties}>
      <div className={styles.line}>
        <button className={styles.bullet} onClick={() => onPatch(task.id, { done: !task.done })} aria-label={task.done ? 'Mark open' : 'Mark done'} title={task.done ? 'Done: click to reopen' : 'Click to tick'} />
        <input ref={ref} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={onKey} onPaste={onPaste} placeholder="Task" spellCheck={false} />
        {task.due && <span className={styles.due}>{task.due}</span>}
        <ProjectTag value={task.projectId} onChange={(id) => id && onPatch(task.id, { projectId: id })} always />
        <button className={styles.remove} onClick={del} aria-label="Delete task" title="Delete task">
          ×
        </button>
      </div>
      <MediaStrip media={task.media} onRemove={onRemoveMedia} />
    </li>
  )
}

/** Logs a progress note for today on a project. */
function ProgressNote() {
  const projects = useProjects()
  const [projectId, setProjectId] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const project = projects.find((p) => p.id === projectId && !p.archived) ?? projects.find((p) => !p.archived)
  const save = () => {
    const text = note.trim()
    if (!text || !project) return
    unwrap(api.progress.notes.$post({ json: { projectId: project.id, date: today(), text } })).then(() => {
      setNote('')
      inform(`Progress noted on ${project.title}`)
      emitChange('global')
    }, fail)
  }
  return (
    <div className={styles.note} style={{ '--c': projectColor(project, projects) } as CSSProperties}>
      <ProjectSelect value={project?.id ?? null} onChange={(id) => id && setProjectId(id)} none="Project…" />
      <input value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} placeholder="Progress today… (Enter to log it)" />
    </div>
  )
}
