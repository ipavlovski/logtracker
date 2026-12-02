import { useEffect, useRef, useState, type ClipboardEvent, type CSSProperties, type KeyboardEvent } from 'react'
import { today } from '../../../shared/dates.ts'
import type { ProjectDTO, TaskDTO, TaskMediaDTO } from '../../../shared/types.ts'
import { api, unwrap } from '../../api.ts'
import { useFetch } from '../../hooks/useFetch.ts'
import { emitChange, useRevision } from '../../state/bus.ts'
import { notify } from '../../state/ui.ts'
import tab from '../Tab/Tab.module.css'
import { NewTask, type Draft } from './NewTask.tsx'
import { MediaStrip, readClipboard, uploadMedia } from './TaskMedia.tsx'
import styles from './Tasks.module.css'

// The Tasks tab: every project as a bullet list of its tasks. Typing edits a task (saved when the caret leaves it);
// Enter adds one below, Tab / Shift+Tab indent, Backspace on an empty task deletes it, a click on the bullet ticks it.
// A project's "progress" line logs a note for today (the Dashboard's Progress card shows notes with the tasks ticked).
// Double-click a project's name to rename it. Projects also tag checklists, activity, trips and the rest (Settings → Projects).
// "+ task", or pasting anywhere in the tab outside a text box, opens the new-task composer (NewTask.tsx): pasted text
// and pictures or videos fill it, and its project can be a new one. Pasting a picture into a task attaches it there.

const MAX_INDENT = 6

const fail = (err: Error) => notify(err.message)

export function Tasks() {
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

  const reload = () => emitChange('global')
  const patch = (id: string, p: Partial<TaskDTO>) => {
    setLocal((l) => l?.map((t) => (t.id === id ? { ...t, ...p } : t)) ?? null)
    unwrap(api.tasks[':id'].$patch({ param: { id }, json: p })).then(() => emitChange('tasks'), fail)
  }
  const add = async (projectId: string, afterId?: string, indent?: number) => {
    try {
      const t = await unwrap(api.tasks.$post({ json: { projectId, text: '', ...(afterId ? { afterId } : {}), ...(indent !== undefined ? { indent } : {}) } }))
      setLocal((l) => [...(l ?? []), t])
      setFocusId(t.id)
      emitChange('tasks')
    } catch (err) {
      fail(err as Error)
    }
  }
  const remove = (t: TaskDTO, focusPrev: boolean) => {
    const list = tasks.filter((x) => x.projectId === t.projectId).sort((a, b) => a.position - b.position)
    const prev = list[list.findIndex((x) => x.id === t.id) - 1]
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
    if (composing) return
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
  }, [composing])

  const projects = (data?.projects ?? []).filter((p) => showArchived || !p.archived)
  const open = tasks.filter((t) => !t.done).length

  return (
    <div className={tab.frame}>
      <header className={tab.header}>
        <h2>Tasks</h2>
        {data && <span className={tab.muted}>{open} open</span>}
        <span className={tab.spacer} />
        <button className={showDone ? tab.on : ''} onClick={() => setShowDone((v) => !v)} title="Show ticked tasks">
          done
        </button>
        <button className={showArchived ? tab.on : ''} onClick={() => setShowArchived((v) => !v)} title="Show archived projects">
          archived
        </button>
        <button className={tab.primary} onClick={() => setDraft({ text: '', files: [] })} title="New task (or paste text, a screenshot or a video into the tab)">
          + task
        </button>
      </header>
      <div className={tab.body}>
        {error && <p className={tab.error}>{error.message}</p>}
        {data && !data.projects.some((p) => !p.archived) && (
          <p className={tab.empty}>No tasks yet. Click + task, or paste text, a screenshot, a GIF or a video here, to add one: tasks are organized by project, and a new one can be made as you add the task. Ticking tasks (and progress notes) shows on the Dashboard’s Progress card.</p>
        )}
        {projects.map((p) => (
          <ProjectList
            key={p.id}
            project={p}
            tasks={tasks.filter((t) => t.projectId === p.id && (showDone || !t.done)).sort((a, b) => a.position - b.position)}
            focusId={focusId}
            onFocused={() => setFocusId(null)}
            onAdd={(afterId, indent) => add(p.id, afterId, indent)}
            onPatch={patch}
            onRemove={remove}
            onAttach={attach}
            onRemoveMedia={removeMedia}
            onChanged={reload}
          />
        ))}
      </div>
      {draft && data && <NewTask projects={data.projects} draft={draft} onClose={() => setDraft(null)} />}
    </div>
  )
}

interface ListProps {
  project: ProjectDTO
  tasks: TaskDTO[]
  focusId: string | null
  onFocused: () => void
  onAdd: (afterId?: string, indent?: number) => void
  onPatch: (id: string, p: Partial<TaskDTO>) => void
  onRemove: (t: TaskDTO, focusPrev: boolean) => void
  onAttach: (taskId: string, files: File[]) => void
  onRemoveMedia: (m: TaskMediaDTO) => void
  onChanged: () => void
}

function ProjectList({ project, tasks, focusId, onFocused, onAdd, onPatch, onRemove, onAttach, onRemoveMedia, onChanged }: ListProps) {
  const [note, setNote] = useState('')
  const saveNote = () => {
    const text = note.trim()
    if (!text) return
    unwrap(api.progress.notes.$post({ json: { projectId: project.id, date: today(), text } })).then(() => {
      setNote('')
      notify(`Progress noted on ${project.title}`)
      onChanged()
    }, fail)
  }
  const [renaming, setRenaming] = useState(false)
  const rename = (value: string) => {
    setRenaming(false)
    const title = value.trim()
    if (title && title !== project.title) unwrap(api.projects[':id'].$patch({ param: { id: project.id }, json: { title } })).then(onChanged, fail)
  }
  const archive = () => unwrap(api.projects[':id'].$patch({ param: { id: project.id }, json: { archived: !project.archived } })).then(onChanged, fail)
  const del = () => {
    if (confirm(`Delete ${project.title} and its ${tasks.length} task(s)?`)) unwrap(api.projects[':id'].$delete({ param: { id: project.id } })).then(onChanged, fail)
  }

  return (
    <section className={`${styles.project} ${project.archived ? styles.archived : ''}`} style={{ '--c': project.color ?? 'var(--accent)' } as CSSProperties}>
      <header>
        <span className={styles.swatch} />
        {renaming ? (
          <NameInput initial={project.title} placeholder="Project name" onDone={rename} />
        ) : (
          <h3 onDoubleClick={() => setRenaming(true)} title="Double-click to rename">
            {project.title}
          </h3>
        )}
        <span className={tab.muted}>{tasks.filter((t) => !t.done).length} open</span>
        <span className={tab.spacer} />
        <div className={tab.row}>
          <button onClick={() => onAdd()}>+ task</button>
          <button onClick={archive}>{project.archived ? 'unarchive' : 'archive'}</button>
          <button onClick={del}>delete</button>
        </div>
      </header>
      <ul className={styles.tasks}>
        {tasks.map((t) => (
          <TaskRow key={t.id} task={t} focus={focusId === t.id} onFocused={onFocused} onAdd={onAdd} onPatch={onPatch} onRemove={onRemove} onAttach={onAttach} onRemoveMedia={onRemoveMedia} />
        ))}
        {!tasks.length && (
          <li className={styles.none}>
            <button onClick={() => onAdd()}>Add a task</button>
          </li>
        )}
      </ul>
      <div className={styles.note}>
        <input value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && saveNote()} placeholder="Progress today… (Enter to log it)" />
      </div>
    </section>
  )
}

function TaskRow({ task, focus, onFocused, onAdd, onPatch, onRemove, onAttach, onRemoveMedia }: { task: TaskDTO; focus: boolean; onFocused: () => void } & Pick<ListProps, 'onAdd' | 'onPatch' | 'onRemove' | 'onAttach' | 'onRemoveMedia'>) {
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
      onAdd(task.id, task.indent)
    } else if (e.key === 'Tab') {
      e.preventDefault()
      const indent = Math.max(0, Math.min(MAX_INDENT, task.indent + (e.shiftKey ? -1 : 1)))
      if (indent !== task.indent) onPatch(task.id, { indent })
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

  return (
    <li className={task.done ? styles.done : ''} style={{ paddingLeft: task.indent * 22 }}>
      <div className={styles.line}>
        <button className={styles.bullet} onClick={() => onPatch(task.id, { done: !task.done })} aria-label={task.done ? 'Mark open' : 'Mark done'} title={task.done ? 'Done: click to reopen' : 'Click to tick'} />
        <input ref={ref} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={onKey} onPaste={onPaste} placeholder="Task" spellCheck={false} />
        {task.due && <span className={styles.due}>{task.due}</span>}
      </div>
      <MediaStrip media={task.media} onRemove={onRemoveMedia} />
    </li>
  )
}

/** A one-line name editor: Enter or leaving it saves, Esc cancels (an empty name too). */
function NameInput({ initial = '', placeholder, onDone }: { initial?: string; placeholder: string; onDone: (value: string) => void }) {
  const done = useRef(false)
  const finish = (v: string) => {
    if (done.current) return
    done.current = true
    onDone(v)
  }
  return (
    <input
      className={styles.name}
      autoFocus
      defaultValue={initial}
      placeholder={placeholder}
      onFocus={(e) => e.target.select()}
      onBlur={(e) => finish(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(e.currentTarget.value)
        if (e.key === 'Escape') finish('')
      }}
    />
  )
}
