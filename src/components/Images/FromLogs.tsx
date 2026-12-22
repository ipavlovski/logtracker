import { useState } from 'react'
import { formatJournalDate } from '../../../shared/dates.ts'
import { isVideo } from '../../../shared/logs/types.ts'
import { useDebounced, useFetch } from '../../hooks/useFetch.ts'
import { api, unwrap } from '../../logs/api.ts'
import { Modal, ModalActions } from '../Modal/Modal.tsx'
import styles from './Images.module.css'

/** Picks images of Logs entries to put on a board: newest first, or those whose entry matches a word or a tag. */
export function FromLogs({ onClose, onAdd }: { onClose: () => void; onAdd: (imageIds: string[]) => void }) {
  const [q, setQ] = useState('')
  const query = useDebounced(q, 250)
  const { data, error } = useFetch(`log-images|${query}`, (signal) => unwrap(api.boards['log-images'].$get({ query: { q: query } }, { init: { signal } })))
  const [picked, setPicked] = useState<string[]>([])
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  return (
    <Modal large title="Add from Logs" onClose={onClose}>
      <div className={styles.picker}>
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="A word of the entry, or a tag…" aria-label="Find images" />
        {error && <p className={styles.muted}>{error.message}</p>}
        {data && !data.images.length && <p className={styles.muted}>{query ? 'No image matches.' : 'No entry has an image yet.'}</p>}
        <div className={styles.pickerGrid}>
          {data?.images.map((i) => (
            <button key={i.id} className={picked.includes(i.id) ? styles.picked : ''} onClick={() => toggle(i.id)} title={`${formatJournalDate(i.date)}${i.entryTitle ? ` · ${i.entryTitle}` : ''}`} aria-pressed={picked.includes(i.id)}>
              {isVideo(i) && !i.thumbUrl ? <video src={i.url} muted preload="metadata" /> : <img src={i.thumbUrl ?? i.url} alt={i.entryTitle} loading="lazy" />}
            </button>
          ))}
        </div>
      </div>
      <ModalActions>
        <button onClick={onClose}>Cancel</button>
        <button
          data-primary
          disabled={!picked.length}
          onClick={() => {
            onAdd(picked)
            onClose()
          }}
        >
          {picked.length ? `Add ${picked.length}` : 'Add'}
        </button>
      </ModalActions>
    </Modal>
  )
}
