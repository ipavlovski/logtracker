import { useState } from 'react'
import { isIsoDate } from '../../../../shared/dates.ts'
import { createEntry } from '../../actions.ts'
import { useStore } from '../../../state/store.ts'
import { openNewEntry, uiStore, type NewEntryDefaults } from '../../state/ui.ts'
import { AutoTextarea } from '../AutoTextarea/AutoTextarea.tsx'
import { CategoryPicker } from '../CategoryPicker/CategoryPicker.tsx'
import { Modal, ModalActions } from '../../../components/Modal/Modal.tsx'
import { TagInput } from '../TagInput/TagInput.tsx'
import styles from './NewEntryDialog.module.css'

export function NewEntryDialog() {
  const defaults = useStore(uiStore, (s) => s.newEntry)
  return defaults ? <Dialog defaults={defaults} /> : null
}

/**
 * Ctrl+Shift+N: new entry with date, title, category and tags (pre-filled from the cursor) and first note.
 * Ctrl+Shift+E in a day's notes: the same for the text being filed, which leaves the notes once the entry exists.
 */
function Dialog({ defaults }: { defaults: NewEntryDefaults }) {
  const [date, setDate] = useState(defaults.date)
  const [title, setTitle] = useState(defaults.title ?? '')
  const [category, setCategory] = useState(defaults.category ?? null)
  const [tags, setTags] = useState(defaults.tags)
  const [content, setContent] = useState(defaults.content ?? '')
  const close = () => openNewEntry(null)

  const submit = () => {
    if (!isIsoDate(date)) return
    close()
    void createEntry({
      date,
      category,
      tags,
      title: title.trim(),
      content,
      afterEntryId: date === defaults.date ? defaults.afterEntryId : undefined,
      filed: defaults.filed,
      // Filing goes on in the notes: the new entry is only shown.
      focus: defaults.filing ? 'flash' : 'node',
    }).then((entry) => entry && defaults.onCreated?.({ category: entry.category, tags: entry.tags }))
  }

  return (
    <Modal title={defaults.filing ? 'File as entry' : 'New entry'} onClose={close}>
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
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </label>
        <label>
          <span>Title</span>
          <input value={title} autoFocus onChange={(e) => setTitle(e.target.value)} placeholder="What is this about?" />
        </label>
        <div className={styles.field}>
          <span>Category</span>
          <div>
            <CategoryPicker value={category} onChange={setCategory} />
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
          {defaults.filing && <small className={styles.hint}>This text leaves the day’s notes when the entry is made.</small>}
        </label>
        <ModalActions>
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" data-primary>
            {defaults.filing ? 'File' : 'Create'} <kbd>Ctrl+Enter</kbd>
          </button>
        </ModalActions>
      </form>
    </Modal>
  )
}
