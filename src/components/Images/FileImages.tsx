import { useRef, useState } from 'react'
import { formatJournalDate, today } from '../../../shared/dates.ts'
import type { BoardDTO, BoardItemDTO, FiledImages } from '../../../shared/logs/types.ts'
import { api, unwrap } from '../../logs/api.ts'
import { EntryForm } from '../../logs/components/NewEntryDialog/EntryForm.tsx'
import { emitChange } from '../../state/bus.ts'
import { notify } from '../../state/ui.ts'
import { addedDays, suggestedDay } from './filing.ts'
import styles from './Images.module.css'

/** Files images of a board as an entry in Logs, under the day they were added unless another is picked. */
export function FileImages({ board, items, onClose, onFiled }: { board: BoardDTO; items: BoardItemDTO[]; onClose: () => void; onFiled: (made: FiledImages, removed: boolean) => void }) {
  const [remove, setRemove] = useState(false)
  const busy = useRef(false)
  const days = addedDays(items)
  const many = items.length > 1
  return (
    <EntryForm
      heading={many ? `File ${items.length} images` : 'File image'}
      submitLabel="File"
      // As the board is tagged and filed, to start from.
      defaults={{ date: suggestedDay(items) ?? today(), category: board.area, tags: board.tags }}
      onClose={onClose}
      dateHint={(date, setDate) =>
        days.length === 1 ? (
          <>
            Added {formatJournalDate(days[0]!.date)}
            {date !== days[0]!.date && (
              <button type="button" className={styles.day} onClick={() => setDate(days[0]!.date)}>
                use it
              </button>
            )}
          </>
        ) : (
          <>
            Added{' '}
            {days.map((d) => (
              <button key={d.date} type="button" className={styles.day} aria-pressed={d.date === date} onClick={() => setDate(d.date)} title={`File under ${formatJournalDate(d.date)}`}>
                {formatJournalDate(d.date)} ({d.count})
              </button>
            ))}
          </>
        )
      }
      onSubmit={(v) => {
        if (busy.current) return
        busy.current = true
        unwrap(api.boards[':id'].items.file.$post({ param: { id: board.id }, json: { ids: items.map((i) => i.id), remove, ...v } })).then(
          (made) => {
            emitChange()
            onFiled(made, remove)
            onClose()
          },
          (err: Error) => {
            busy.current = false
            notify(err.message)
          },
        )
      }}
    >
      <span className={styles.check}>
        <input id="file-remove" type="checkbox" checked={remove} onChange={(e) => setRemove(e.target.checked)} />
        <label htmlFor="file-remove">Take {many ? 'them' : 'it'} off the board</label>
      </span>
    </EntryForm>
  )
}
