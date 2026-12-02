import { useEffect, useRef, useState, type ClipboardEvent, type CSSProperties } from 'react'
import type { ProjectDTO } from '../../../shared/types.ts'
import { api, unwrap } from '../../api.ts'
import { emitChange } from '../../state/bus.ts'
import { PALETTE, projectColor } from '../../state/projects.ts'
import { notify } from '../../state/ui.ts'
import { Modal, ModalActions } from '../Modal/Modal.tsx'
import pick from '../Projects/Projects.module.css'
import { PendingStrip, readClipboard, uploadMedia } from './TaskMedia.tsx'
import styles from './Tasks.module.css'

// The new-task composer, opened by "+ task" or by pasting into the Tasks tab: the task's text, its project (or a new
// one, named here) and any pictures or videos pasted. Pasting into it adds more. Enter adds the task.

const NEW = '__new__'
const LAST = 'logtracker.tasks.project'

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

export function NewTask({ projects, draft, onClose }: { projects: ProjectDTO[]; draft: Draft; onClose: () => void }) {
  const active = projects.filter((p) => !p.archived)
  // The project last added to, while it is active; else the top one; with none, a new one.
  const initial = (() => {
    const last = localStorage.getItem(LAST)
    return active.find((p) => p.id === last)?.id ?? active[0]?.id ?? NEW
  })()
  const [text, setText] = useState(oneLine(draft.text))
  const [files, setFiles] = useState(draft.files)
  const [projectId, setProjectId] = useState(initial)
  const [projectName, setProjectName] = useState('')
  const [busy, setBusy] = useState(false)
  const textRef = useRef<HTMLInputElement>(null)
  useEffect(() => textRef.current?.focus(), [])

  const creating = projectId === NEW
  const ready = (text.trim() || files.length) && (!creating || projectName.trim()) && !busy

  const onPaste = (e: ClipboardEvent) => {
    const clip = readClipboard(e.clipboardData)
    if (clip.refused.length) notify(`Not a picture or a video: ${clip.refused.join(', ')}`)
    if (!clip.files.length) return // text goes where the caret is
    e.preventDefault()
    setFiles((f) => [...f, ...clip.files])
    // Text pasted with the pictures (a page's caption, say) fills the task's text when it is empty.
    if (clip.text.trim() && !text.trim()) setText(oneLine(clip.text))
  }

  const add = async () => {
    if (!ready) return
    setBusy(true)
    try {
      let pid = projectId
      if (creating) {
        const p = await unwrap(api.projects.$post({ json: { title: projectName.trim(), color: PALETTE[projects.length % PALETTE.length]! } }))
        pid = p.id
      }
      const t = await unwrap(api.tasks.$post({ json: { projectId: pid, text: text.trim() } }))
      localStorage.setItem(LAST, pid)
      try {
        await uploadMedia(t.id, files)
      } catch (err) {
        notify(`The task is added, but not all of its media: ${(err as Error).message}`)
      }
      emitChange(creating ? 'global' : 'tasks')
      onClose()
    } catch (err) {
      notify((err as Error).message)
      setBusy(false)
    }
  }

  const current = active.find((p) => p.id === projectId)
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
          <select
            className={pick.select}
            style={{ '--c': creating ? 'var(--accent)' : projectColor(current, projects) } as CSSProperties}
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            aria-label="Project"
          >
            {active.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
            <option value={NEW}>+ New project…</option>
          </select>
          {creating && (
            <input
              className={styles.composerNewProject}
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), void add())}
              placeholder="New project's name"
              autoFocus={active.length > 0}
              spellCheck={false}
            />
          )}
          <span className={styles.composerHint}>Paste a screenshot, GIF or video to attach it</span>
        </div>
      </div>
      <ModalActions>
        <button onClick={onClose}>Cancel</button>
        <button data-primary onClick={() => void add()} disabled={!ready}>
          {busy ? 'Adding…' : 'Add task'}
        </button>
      </ModalActions>
    </Modal>
  )
}
