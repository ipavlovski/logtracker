import { useEffect, useRef, useState, type ClipboardEvent, type CSSProperties, type KeyboardEvent } from 'react'
import { formatJournalDate, shiftDate, today, toIsoDate, weekday } from '../../../shared/dates.ts'
import { isUnderProject, projectLevels } from '../../../shared/logs/projects.ts'
import { TASK_WORDS, tagsSayingProject, taskState, withoutProjectTags, type TaskWord } from '../../../shared/tasks.ts'
import type { TaskDTO, TaskMediaDTO } from '../../../shared/types.ts'
import { api, unwrap } from '../../api.ts'
import { useFetch } from '../../hooks/useFetch.ts'
import { emitChange, useRevision } from '../../state/bus.ts'
import { ProjectInput } from '../../logs/components/ProjectInput/ProjectInput.tsx'
import { wordClass } from '../../logs/components/TaskTitle/TaskTitle.tsx'
import { requestReveal } from '../../logs/state/journal.ts'
import { openDate } from '../../logs/state/panes.ts'
import { useProjects } from '../../logs/state/projects.ts'
import { useAllTags } from '../../logs/state/tags.ts'
import { useTagChoices, useTagColor } from '../../state/taxonomy.ts'
import { useTabActive } from '../../state/tabActive.ts'
import { inform, notify, openTab } from '../../state/ui.ts'
import { DateInput } from '../DatePicker/DateInput.tsx'
import tab from '../Tab/Tab.module.css'
import { EntryTagCell, TagCell, TagSelect } from '../Taxonomy/Taxonomy.tsx'
import { lastTags, NewTask, type Draft } from './NewTask.tsx'
import { MediaStrip, readClipboard, uploadMedia } from './TaskMedia.tsx'
import styles from './Tasks.module.css'

// The Tasks tab: every task as its own card, under a heading per day it was added (newest day first; within a day, in
// the order they were added). Each card carries its tags (click to change them; its colour is its first tag's). Typing
// edits a task (saved when the caret leaves it); Enter adds another with the same tags (kept once it has text: one left
// empty goes away), Backspace on an empty task deletes it, a click on the bullet ticks it. A task can have a due date
// (shown red once it has passed). The list is grouped by day, or by project, and the projects at the left narrow it to
// one; TASK, NEXT and DONE in the header narrow it to those. An entry of the Logs titled "TASK: …", "NEXT: …" or
// "DONE: …" is a card here too, with its text under it: what changes here changes the entry, and × only takes that word
// off its title. The "progress" line at the bottom logs
// a note for today under a tag (the Dashboard's Progress card shows notes with the tasks ticked); today's notes are
// listed under it, to edit or remove. Tags are managed in Settings → Tags.
// "+ task", or pasting anywhere in the tab outside a text box, opens the new-task composer (NewTask.tsx): pasted text
// and pictures or videos fill it. Pasting a picture into a task attaches it there.

const fail = (err: Error) => notify(err.message)

// A task that is on screen only: added with Enter, not saved until it has text.
const DRAFT = 'draft:'
const isDraft = (t: TaskDTO) => t.id.startsWith(DRAFT)

/** The day a task is listed under: the one it was added on, or its entry's. */
const dayOf = (t: TaskDTO) => t.entry?.date ?? toIsoDate(new Date(t.createdAt))

const inProject = (t: TaskDTO, only: string | null) => (only === null ? !t.project : !only || (!!t.project && isUnderProject(t.project, only)))

function dayHeading(day: string): string {
  const now = today()
  if (day === now) return 'Today'
  if (day === shiftDate(now, -1)) return 'Yesterday'
  return `${weekday(day)} · ${formatJournalDate(day)}`
}

export function Tasks() {
  const tabActive = useTabActive()
  const rev = useRevision('tasks')
  // Which of TASK, NEXT and DONE are shown; none picked shows them all.
  const [states, setStates] = useState<TaskWord[]>([])
  const [showArchived, setShowArchived] = useState(false)
  const [focusId, setFocusId] = useState<string | null>(null)
  const [local, setLocal] = useState<TaskDTO[] | null>(null)
  // The project shown: every task (''), one project with its sub-projects, or those without one (null).
  const [only, setOnly] = useState<string | null>('')
  const [group, setGroup] = useState<'day' | 'project'>(() => (localStorage.getItem('tasks.group') === 'project' ? 'project' : 'day'))
  // Tasks added with Enter that have no text yet: here only, until they get some.
  const [drafts, setDrafts] = useState<TaskDTO[]>([])
  const { data, error } = useFetch(`tasks|${rev}`, (signal) => unwrap(api.tasks.$get({ query: {} }, { init: { signal } })))
  // Edits apply here at once and are saved in the background; a refetch replaces them.
  useEffect(() => setLocal(data?.tasks ?? null), [data])
  const tasks = [...(local ?? []), ...drafts]
  // What was shown before a save that failed comes back with the refetch.
  const failed = (err: Error) => (fail(err), emitChange('tasks'))
  const dropDraft = (id: string) => setDrafts((d) => d.filter((x) => x.id !== id))
  /** Saves a draft as a task, with what it has so far. */
  const keep = async (draft: TaskDTO, p: Partial<TaskDTO> = {}): Promise<TaskDTO | null> => {
    try {
      const t = await unwrap(api.tasks.$post({ json: { text: p.text ?? draft.text, due: p.due ?? draft.due, project: draft.project, tags: draft.tags, area: draft.area } }))
      dropDraft(draft.id)
      setLocal((l) => [...(l ?? []), t])
      emitChange('tasks')
      return t
    } catch (err) {
      fail(err as Error)
      return null
    }
  }

  const patch = (id: string, p: Partial<TaskDTO>) => {
    const draft = drafts.find((d) => d.id === id)
    if (draft) {
      const next = { ...draft, ...p }
      if (next.text.trim()) void keep(draft, p)
      else setDrafts((d) => d.map((x) => (x.id === id ? next : x)))
      return
    }
    setLocal((l) => l?.map((t) => (t.id === id ? { ...t, ...p } : t)) ?? null)
    unwrap(api.tasks[':id'].$patch({ param: { id }, json: p })).then(() => emitChange('tasks'), failed)
  }
  // A new task is a TASK: it shows even when only others were.
  const showNew = () => setStates((s) => (s.length && !s.includes('TASK') ? [...s, 'TASK'] : s))
  const add = (like: TaskDTO) => {
    showNew()
    const t: TaskDTO = { id: `${DRAFT}${Date.now()}`, project: like.project, entry: null, text: '', word: 'TASK', done: false, doneAt: null, createdAt: Date.now(), position: Number.MAX_SAFE_INTEGER, due: null, tags: withoutProjectTags(like.tags), area: like.area, media: [] }
    setDrafts((d) => [...d, t])
    setFocusId(t.id)
  }
  const remove = (t: TaskDTO, focusPrev: boolean) => {
    const prev = shown[shown.findIndex((x) => x.id === t.id) - 1]
    if (focusPrev && prev) setFocusId(prev.id)
    if (isDraft(t)) return dropDraft(t.id)
    setLocal((l) => l?.filter((x) => x.id !== t.id) ?? null)
    unwrap(api.tasks[':id'].$delete({ param: { id: t.id } })).then(() => emitChange('tasks'), failed)
  }

  const removeMedia = (m: TaskMediaDTO) => {
    setLocal((l) => l?.map((t) => (t.id === m.taskId ? { ...t, media: t.media.filter((x) => x.id !== m.id) } : t)) ?? null)
    unwrap(api.tasks.media[':mediaId'].$delete({ param: { mediaId: m.id } })).then(() => emitChange('tasks'), failed)
  }
  const attach = async (taskId: string, files: File[]) => {
    // A picture pasted into a task with no text yet makes it a task.
    const draft = drafts.find((d) => d.id === taskId)
    if (tasks.find((t) => t.id === taskId)?.entry) return notify('This task is an entry: paste the picture into it in Logs.')
    const id = draft ? (await keep(draft))?.id : taskId
    if (id) await uploadMedia(id, files).then(() => emitChange('tasks'), failed)
  }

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
      setStates((s) => (s.length && !s.includes('TASK') ? [...s, 'TASK'] : s))
      setDraft({ text: clip.text, files: clip.files })
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [composing, tabActive])

  // Tasks under a tag hidden in Settings (a finished project) are out of the way until asked for.
  const hidden = new Set(useAllTags().filter((t) => t.hidden).map((t) => t.path))
  const isArchived = (t: TaskDTO) => t.entry?.archived || (t.tags.length > 0 && t.tags.every((x) => hidden.has(x)))
  // Oldest first, as the server sends them; a task added here goes last.
  const listed = tasks.filter((t) => showArchived || !isArchived(t))
  const picked = (t: TaskDTO) => !states.length || states.includes(taskState(t))
  const here = listed.filter((t) => inProject(t, only))
  const shown = here.filter(picked)
  // Sections: a day each, newest first; or a project each, by name, tasks without one last.
  const sections = new Map<string, TaskDTO[]>()
  for (const t of shown) {
    const key = group === 'day' ? dayOf(t) : (t.project ?? '')
    sections.set(key, [...(sections.get(key) ?? []), t])
  }
  const keys = group === 'day' ? [...sections.keys()].sort().reverse() : [...sections.keys()].sort((a, b) => Number(!a) - Number(!b) || a.localeCompare(b))
  const open = tasks.filter((t) => !t.done && !isArchived(t))

  return (
    <div className={tab.frame}>
      <header className={tab.header}>
        <h2>Tasks</h2>
        {data && <span className={tab.muted}>{open.filter((t) => inProject(t, only)).length} open</span>}
        <span className={tab.spacer} />
        <button
          className={group === 'project' ? tab.on : ''}
          onClick={() => {
            const next = group === 'project' ? 'day' : 'project'
            localStorage.setItem('tasks.group', next)
            setGroup(next)
          }}
          title="Group by project instead of by the day added"
        >
          by project
        </button>
        {TASK_WORDS.map((w) => {
          const on = states.includes(w)
          return (
            <button key={w} className={on ? tab.on : ''} aria-pressed={on} onClick={() => setStates((s) => (on ? s.filter((x) => x !== w) : [...s, w]))} title={`${on ? 'Stop showing' : 'Show'} only ${w} (pick several to show them together)`}>
              <span className={wordClass(w)}>{w}</span> {here.filter((t) => taskState(t) === w).length}
            </button>
          )
        })}
        <button className={showArchived ? tab.on : ''} onClick={() => setShowArchived((v) => !v)} title="Show tasks whose tags are hidden (Settings → Tags), and archived entries">
          archived
        </button>
        <button className={tab.primary} onClick={() => (showNew(), setDraft({ text: '', files: [] }))} title="New task (or paste text, a screenshot or a video into the tab)">
          + task
        </button>
      </header>
      <div className={styles.layout}>
        <Projects tasks={states.length ? listed.filter(picked) : open} only={only} onPick={setOnly} />
        <div className={tab.body}>
          {error && <p className={tab.error}>{error.message}</p>}
          {data && !shown.length && (
            <p className={tab.empty}>
              {tasks.length
                ? 'No tasks here.'
                : 'No tasks yet. Click + task, or paste text, a screenshot, a GIF or a video here, to add one. An entry in Logs whose title starts with “TASK: ”, “NEXT: ” or “DONE: ” is listed here too. Ticking tasks (and progress notes) shows on the Dashboard’s Progress card.'}
            </p>
          )}
          {keys.map((key) => (
            <section key={key} className={styles.day}>
              <h3 className={styles.divider}>
                <span>{group === 'day' ? dayHeading(key) : key || 'No project'}</span>
              </h3>
              <ul className={styles.tasks}>
                {sections.get(key)!.map((t) => (
                  <TaskCard
                    key={t.id}
                    task={t}
                    focus={focusId === t.id}
                    onFocused={() => setFocusId(null)}
                    onAdd={add}
                    onPatch={patch}
                    onRemove={remove}
                    onAttach={attach}
                    onRemoveMedia={removeMedia}
                    onProject={setOnly}
                  />
                ))}
              </ul>
            </section>
          ))}
          {data && <ProgressNote />}
        </div>
      </div>
      {draft && data && <NewTask draft={draft} project={only || null} onClose={() => setDraft(null)} />}
    </div>
  )
}

interface CardProps {
  task: TaskDTO
  focus: boolean
  onFocused: () => void
  onAdd: (like: TaskDTO) => void
  onPatch: (id: string, p: Partial<TaskDTO>) => void
  onRemove: (t: TaskDTO, focusPrev: boolean) => void
  onAttach: (taskId: string, files: File[]) => void
  onRemoveMedia: (m: TaskMediaDTO) => void
  /** A click on a level of its project. */
  onProject: (project: string) => void
}

function TaskCard({ task, focus, onFocused, onAdd, onPatch, onRemove, onAttach, onRemoveMedia, onProject }: CardProps) {
  const ref = useRef<HTMLInputElement>(null)
  const [text, setText] = useState(task.text)
  useEffect(() => setText(task.text), [task.text])
  useEffect(() => {
    if (!focus) return
    ref.current?.focus()
    onFocused()
  }, [focus, onFocused])

  const draft = isDraft(task)
  const commit = () => text !== task.text && onPatch(task.id, { text })
  // Leaving a new task empty leaves no task.
  const onBlur = () => (draft && !text.trim() ? onRemove(task, false) : commit())
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      // Enter on an empty new task ends the run of new tasks.
      if (draft && !text.trim()) return ref.current?.blur()
      commit()
      onAdd(task)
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
  const del = () => onRemove(task, false)
  const { entry } = task
  // A tag that says the project too ("project/house") is shown as the project only.
  const said = tagsSayingProject(task.tags, task.project)
  const openEntry = () => {
    openTab('logs')
    openDate(entry!.date, { focus: true })
    requestReveal({ date: entry!.date, entryId: entry!.id, mode: 'flash' })
  }
  const color = useTagColor()
  const overdue = !!task.due && !task.done && task.due < today()

  return (
    <li className={`${styles.task} ${task.done ? styles.done : ''}`} style={{ '--c': color(task.tags[0]) } as CSSProperties}>
      <div className={styles.line}>
        <button className={styles.bullet} onClick={() => onPatch(task.id, { done: !task.done })} aria-label={task.done ? 'Mark open' : 'Mark done'} title={task.done ? 'Done: click to reopen' : 'Click to tick'} />
        {taskState(task) === 'NEXT' && <span className={`${styles.word} ${wordClass('NEXT')}`}>NEXT</span>}
        <input ref={ref} value={text} onChange={(e) => setText(e.target.value)} onBlur={onBlur} onKeyDown={onKey} onPaste={onPaste} placeholder="Task" spellCheck={false} />
        {!draft && (
          <DateInput
            className={`${styles.due} ${task.due ? styles.set : ''} ${overdue ? styles.overdue : ''}`}
            clearable
            value={task.due ?? ''}
            onChange={(e) => onPatch(task.id, { due: e.target.value || null })}
            title={task.due ? (overdue ? `Was due ${formatJournalDate(task.due)}` : `Due ${formatJournalDate(task.due)}`) : 'Set a due date'}
            aria-label="Due date"
          />
        )}
        {!draft && <ProjectInput value={task.project} onChange={(project) => onPatch(task.id, { project })} onOpen={onProject} />}
        {!draft && (entry ? <EntryTagCell id={entry.id} tags={task.tags} area={task.area} onChanged={() => emitChange('taxonomy')} /> : <TagCell kind="task" id={task.id} tags={task.tags.filter((t) => !said.includes(t))} keep={said} area={task.area} always />)}
        <button className={styles.remove} onClick={del} aria-label={entry ? 'Not a task' : 'Delete task'} title={entry ? `Not a task: the entry stays in Logs, without “${task.word}:” in its title` : 'Delete task'}>
          ×
        </button>
      </div>
      {entry && (
        <button className={styles.entry} onClick={openEntry} title="Open the entry in Logs">
          {entry.note && <span className={styles.entryNote}>{entry.note}</span>}
          <span className={styles.entryLink}>Logs · {formatJournalDate(entry.date)} →</span>
        </button>
      )}
      <MediaStrip media={task.media} onRemove={onRemoveMedia} />
    </li>
  )
}

/** Every project there is, with how many of `tasks` it has (its sub-projects' too): a click shows only those. */
function Projects({ tasks, only, onPick }: { tasks: TaskDTO[]; only: string | null; onPick: (only: string | null) => void }) {
  const projects = useProjects()
  const row = (key: string | null, label: string, count: number, depth = 0) => (
    <li key={key ?? 'none'}>
      <button className={`${only === key ? styles.picked : ''} ${count ? '' : styles.idle}`} style={{ '--d': depth } as CSSProperties} aria-pressed={only === key} title={key || label} onClick={() => onPick(only === key ? '' : key)}>
        <span>{label}</span>
        {count > 0 && <b>{count}</b>}
      </button>
    </li>
  )
  return (
    <nav className={styles.projects} aria-label="Projects">
      <h3>Projects</h3>
      <ul>
        {row('', 'All', tasks.length)}
        {projects.map((p) => {
          const levels = projectLevels(p.name)
          return row(p.name, levels.at(-1)!.name, tasks.filter((t) => inProject(t, p.name)).length, levels.length - 1)
        })}
        {row(null, 'No project', tasks.filter((t) => !t.project).length)}
      </ul>
    </nav>
  )
}

/** Logs a progress note for today under a tag; today's notes are listed under it, to reword or remove. */
function ProgressNote() {
  const choices = useTagChoices()
  const color = useTagColor()
  const rev = useRevision()
  const [tag, setTag] = useState(() => lastTags()[0] ?? '')
  const [note, setNote] = useState('')
  const day = today()
  const logged = useFetch(`progress-today|${day}|${rev}`, (signal) => unwrap(api.progress.$get({ query: { from: day, to: day } }, { init: { signal } })))
  const notes = (logged.data?.items ?? []).filter((i) => i.kind === 'note')
  const changed = () => emitChange('global')
  const save = () => {
    const text = note.trim()
    if (!text) return
    unwrap(api.progress.notes.$post({ json: { tags: tag ? [tag] : [], date: day, text } })).then(() => {
      setNote('')
      inform(tag ? `Progress noted under ${tag}` : 'Progress noted')
      changed()
    }, fail)
  }
  return (
    <>
      <div className={styles.note} style={{ '--c': color(tag || null) } as CSSProperties}>
        <TagSelect value={tag} onChange={setTag} choices={choices} none="No tag" />
        <input value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} placeholder="Progress today… (Enter to log it)" />
      </div>
      {notes.length > 0 && (
        <ul className={styles.notes}>
          {notes.map((n) => (
            <li key={n.id} style={{ '--c': color(n.tag) } as CSSProperties}>
              <span className={styles.noteTag}>{n.tag ?? 'no tag'}</span>
              <input
                defaultValue={n.text}
                key={n.text}
                aria-label="Progress note"
                onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                onBlur={(e) => {
                  const text = e.target.value.trim()
                  if (!text) e.target.value = n.text
                  else if (text !== n.text) unwrap(api.progress.notes[':id'].$patch({ param: { id: n.id }, json: { text } })).then(changed, fail)
                }}
              />
              <button className={styles.remove} onClick={() => unwrap(api.progress.notes[':id'].$delete({ param: { id: n.id } })).then(changed, fail)} aria-label="Delete note" title="Delete note">
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
