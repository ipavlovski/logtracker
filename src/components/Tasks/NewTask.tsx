import { useEffect, useRef, useState, type ClipboardEvent } from 'react'
import { api, unwrap } from '../../api.ts'
import { emitChange } from '../../state/bus.ts'
import { notify } from '../../state/ui.ts'
import { Modal, ModalActions } from '../Modal/Modal.tsx'
import { TagsField } from '../Taxonomy/Taxonomy.tsx'
import { PendingStrip, readClipboard, uploadMedia } from './TaskMedia.tsx'
import styles from './Tasks.module.css'

// The new-task composer, opened by "+ task" or by pasting into the Tasks tab: the task's text, its tags (new ones
// are made by typing them) and any pictures or videos pasted. Pasting into it adds more. Enter adds the task.

const LAST = 'logtracker.tasks.tags'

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

export function NewTask({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const [text, setText] = useState(oneLine(draft.text))
  const [files, setFiles] = useState(draft.files)
  const [tags, setTags] = useState(lastTags)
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

  const add = async () => {
    if (!ready) return
    setBusy(true)
    try {
      const t = await unwrap(api.tasks.$post({ json: { text: text.trim(), tags, area } }))
      localStorage.setItem(LAST, JSON.stringify(tags))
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
          <TagsField tags={tags} onTags={setTags} area={area} onArea={setArea} placeholder="tags, e.g. project/house" />
        </div>
        <span className={styles.composerHint}>Paste a screenshot, GIF or video to attach it</span>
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
