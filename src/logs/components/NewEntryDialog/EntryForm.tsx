import { useState, type ReactNode } from 'react'
import { isIsoDate } from '../../../../shared/dates.ts'
import { DateInput } from '../../../components/DatePicker/DateInput.tsx'
import { Modal, ModalActions } from '../../../components/Modal/Modal.tsx'
import { useProjects } from '../../state/projects.ts'
import type { NewEntryDefaults } from '../../state/ui.ts'
import { AutoTextarea } from '../AutoTextarea/AutoTextarea.tsx'
import { CategoryPicker } from '../CategoryPicker/CategoryPicker.tsx'
import { ConfirmNew } from '../ConfirmNew/ConfirmNew.tsx'
import { cleanProject, isNewProject, ProjectInput } from '../ProjectInput/ProjectInput.tsx'
import { TagInput } from '../TagInput/TagInput.tsx'
import styles from './NewEntryDialog.module.css'

export interface EntryValues {
  date: string
  title: string
  category: string | null
  project: string | null
  tags: string[]
  content: string
}

interface Props {
  heading: string
  submitLabel: string
  defaults: Pick<NewEntryDefaults, 'date' | 'title' | 'category' | 'project' | 'tags' | 'content'>
  onSubmit: (values: EntryValues) => void
  onClose: () => void
  /** Under the date, e.g. days to pick from. */
  dateHint?: (date: string, setDate: (date: string) => void) => ReactNode
  noteHint?: string
  /** More fields, above the buttons. */
  children?: ReactNode
}

/** The dialog an entry is made with: its day, title, category, project, tags and first note. */
export function EntryForm({ heading, submitLabel, defaults, onSubmit, onClose, dateHint, noteHint, children }: Props) {
  const [date, setDate] = useState(defaults.date)
  const [title, setTitle] = useState(defaults.title ?? '')
  const [category, setCategory] = useState(defaults.category ?? null)
  const [project, setProject] = useState(defaults.project ?? null)
  const [tags, setTags] = useState(defaults.tags)
  const [content, setContent] = useState(defaults.content ?? '')

  const projects = useProjects()
  // A project no entry has yet is asked about before the entry is made.
  const [asking, setAsking] = useState<string | null>(null)

  const submit = (sure = false) => {
    if (!isIsoDate(date)) return
    const name = cleanProject(project)
    if (name && !sure && isNewProject(projects, name)) return setAsking(name)
    setAsking(null)
    onSubmit({ date, title: title.trim(), category, project, tags, content })
  }

  return (
    <Modal title={heading} onClose={onClose}>
      <form
        className={styles.form}
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault()
            submit()
          }
        }}
      >
        <label>
          <span>Date</span>
          <DateInput value={date} onChange={(e) => setDate(e.target.value)} required />
        </label>
        {dateHint && <small className={styles.dateHint}>{dateHint(date, setDate)}</small>}
        <label>
          <span>Title</span>
          <input value={title} autoFocus onChange={(e) => setTitle(e.target.value)} placeholder="What is this about?" />
        </label>
        <div className={styles.row}>
          <div className={styles.field}>
            <span>Category</span>
            <div>
              <CategoryPicker value={category} onChange={setCategory} />
            </div>
          </div>
          <div className={`${styles.field} ${styles.grow}`}>
            <span>Project</span>
            <div>
              <ProjectInput value={project} onChange={setProject} placeholder="none" live />
            </div>
          </div>
        </div>
        <div className={styles.field}>
          <span>Tags</span>
          <div className={styles.box}>
            <TagInput value={tags} onChange={setTags} placeholder="add tags…" />
          </div>
        </div>
        <label>
          <span>Note</span>
          <AutoTextarea className={styles.note} value={content} onChange={(e) => setContent(e.target.value)} placeholder="optional" />
          {noteHint && <small className={styles.hint}>{noteHint}</small>}
        </label>
        {children}
        <ModalActions>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" data-primary>
            {submitLabel} <kbd>Ctrl+Enter</kbd>
          </button>
        </ModalActions>
      </form>
      {asking && <ConfirmNew kind="project" name={asking} onYes={() => submit(true)} onNo={() => setAsking(null)} />}
    </Modal>
  )
}
