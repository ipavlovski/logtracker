import { useEffect, useRef, useState, type ClipboardEvent } from 'react'
import { projectOfTags, withoutProjectTags } from '../../../shared/tasks.ts'
import { api, unwrap } from '../../api.ts'
import { ConfirmNew } from '../../logs/components/ConfirmNew/ConfirmNew.tsx'
import { cleanProject, isNewProject, ProjectInput } from '../../logs/components/ProjectInput/ProjectInput.tsx'
import { useProjects } from '../../logs/state/projects.ts'
import { emitChange } from '../../state/bus.ts'
import { notify } from '../../state/ui.ts'
import { Modal, ModalActions } from '../Modal/Modal.tsx'
import { TagsField } from '../Taxonomy/Taxonomy.tsx'
import { PendingStrip, readClipboard, uploadMedia } from './TaskMedia.tsx'
import styles from './Tasks.module.css'

// The new-task composer, opened by "+ task" or by pasting into the Tasks tab: the task's text, its project, its tags (new ones
// are made by typing them) and any pictures or videos pasted. Pasting into it adds more. Enter adds the task.

const LAST = 'logtracker.tasks.tags'
const LAST_PROJECT = 'logtracker.tasks.project'

/** The tags the last task was added with: the next one starts from them. */
export function lastTags(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(LAST) ?? '[]') as unknown
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}

export interface Draft {
  text: string
  files: File[]
}

/** Pasted text as one task's text: its lines joined. */
export const oneLine = (text: string) =>
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .join(' ')

/** `project`: the one the list shows only, for the task to start in. */
export function NewTask({ draft, project: shown, onClose }: { draft: Draft; project: string | null; onClose: () => void }) {
  const [text, setText] = useState(oneLine(draft.text))
  const [files, setFiles] = useState(draft.files)
  const [project, setProject] = useState(() => shown ?? localStorage.getItem(LAST_PROJECT) ?? projectOfTags(lastTags()))
  const projects = useProjects()
  // A project nothing has yet is asked about first.
  const [asking, setAsking] = useState<string | null>(null)
  const [tags, setTags] = useState(() => withoutProjectTags(lastTags()))
  const [area, setArea] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const textRef = useRef<HTMLInputElement>(null)
  useEffect(() => textRef.current?.focus(), [])

  const ready = (text.trim() || files.length) && !busy

  const onPaste = (e: ClipboardEvent) => {
    const clip = readClipboard(e.clipboardData)
    if (clip.refused.length) notify(`Not a picture or a video: ${clip.refused.join(', ')}`)
    if (!clip.files.length) return // text goes where the caret is
    e.preventDefault()
    setFiles((f) => [...f, ...clip.files])
    // Text pasted with the pictures (a page's caption, say) fills the task's text when it is empty.
    if (clip.text.trim() && !text.trim()) setText(oneLine(clip.text))
  }

  const add = async (sure = false) => {
    if (!ready) return
    const name = cleanProject(project)
    if (name && !sure && isNewProject(projects, name)) return setAsking(name)
    setAsking(null)
    setBusy(true)
    try {
      const t = await unwrap(api.tasks.$post({ json: { text: text.trim(), project: name || null, tags, area } }))
      localStorage.setItem(LAST, JSON.stringify(tags))
      localStorage.setItem(LAST_PROJECT, name)
      try {
        await uploadMedia(t.id, files)
      } catch (err) {
        notify(`The task is added, but not all of its media: ${(err as Error).message}`)
      }
      emitChange('global')
      onClose()
    } catch (err) {
      notify((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <Modal title="New task" onClose={onClose} spotlight className={styles.composer}>
      <div className={styles.composerBody} onPaste={onPaste}>
        <input
          ref={textRef}
          className={styles.composerText}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), void add())}
          placeholder={files.length ? 'What is it? (optional with a picture)' : 'What needs doing?'}
          spellCheck={false}
        />
        <PendingStrip files={files} onRemove={(f) => setFiles((l) => l.filter((x) => x !== f))} />
        <div className={styles.composerProject}>
          <span className={styles.composerField}>
            <ProjectInput value={project} onChange={setProject} placeholder="project" live />
          </span>
          <TagsField tags={tags} onTags={setTags} area={area} onArea={setArea} placeholder="tags" />
        </div>
        <span className={styles.composerHint}>Paste a screenshot, GIF or video to attach it</span>
      </div>
      <ModalActions>
        <button onClick={onClose}>Cancel</button>
        <button data-primary onClick={() => void add()} disabled={!ready}>
          {busy ? 'Adding…' : 'Add task'}
        </button>
      </ModalActions>
      {asking && <ConfirmNew kind="project" name={asking} onYes={() => void add(true)} onNo={() => setAsking(null)} />}
    </Modal>
  )
}
