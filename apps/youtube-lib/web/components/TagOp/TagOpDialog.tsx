import { useState } from 'react'
import { isUnder, normalizeTag, SIGIL, TAG_SEP } from '../../../shared/tags.ts'
import { api, unwrap } from '../../client/api.ts'
import { useStore } from '../../client/store.ts'
import { useAllTags } from '../../client/tags.ts'
import { notify } from '../../client/ui.ts'
import { bumpYt, renameTagFilter } from '../../client/youtube.ts'
import { Modal, ModalActions } from '../Modal/Modal.tsx'
import { TagInput } from '../TagInput/TagInput.tsx'
import { startTagOp, tagOpStore, type TagOp } from './tagOps.ts'
import styles from './TagOp.module.css'

export function TagOpDialog() {
  const op = useStore(tagOpStore, (s) => s)
  if (!op) return null
  return <Dialog key={`${op.kind}:${op.op}:${op.tag}`} op={op} />
}

const TITLES = { rename: 'Rename', merge: 'Merge', branch: 'Branch into sub-', delete: 'Delete' }

function Dialog({ op }: { op: TagOp }) {
  const { kind } = op
  const noun = kind === 'category' ? 'category' : 'tag'
  const sub = kind === 'category' ? 'sub-categories' : 'sub-tags'
  const name = (path: string) => SIGIL[kind] + path
  const title = op.op === 'branch' ? TITLES.branch + noun : `${TITLES[op.op]} ${noun}`
  const all = useAllTags(kind)
  const [text, setText] = useState(op.op === 'branch' ? `${op.tag}${TAG_SEP}` : op.op === 'rename' ? op.tag : '')
  const [target, setTarget] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const close = () => startTagOp(null)
  const branchCount = op.op === 'branch' ? op.videoIds.length : 0

  const to = op.op === 'merge' ? (target[0] ?? '') : normalizeTag(text)
  const exists = all.some((t) => t.path === to)
  const invalid = op.op !== 'delete' && (!to || to === op.tag || (op.op !== 'branch' && isUnder(to, op.tag) && to !== op.tag) || (op.op === 'merge' && !exists))

  const submit = async () => {
    if (invalid || busy) return
    setBusy(true)
    try {
      if (op.op === 'delete') {
        await unwrap(api.tags.delete.$post({ json: { kind, tag: op.tag } }))
        renameTagFilter(kind, op.tag, null)
      } else if (op.op === 'branch') {
        await unwrap(api.tags.branch.$post({ json: { kind, from: op.tag, to, videoIds: op.videoIds } }))
      } else {
        await unwrap((op.op === 'merge' ? api.tags.merge : api.tags.rename).$post({ json: { kind, from: op.tag, to } }))
        renameTagFilter(kind, op.tag, to)
      }
      bumpYt()
      close()
    } catch (err) {
      notify((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <Modal title={title} onClose={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        {op.op === 'delete' && (
          <p className={styles.dialogText}>
            Remove <b>{name(op.tag)}</b> and all its {sub} from every video? The videos themselves are kept.
          </p>
        )}
        {(op.op === 'rename' || op.op === 'branch') && (
          <>
            <p className={styles.dialogText}>
              {op.op === 'rename' ? (
                <>
                  New path for <b>{name(op.tag)}</b> ({sub} move along).
                </>
              ) : (
                <>
                  Move {branchCount} selected {branchCount === 1 ? 'video' : 'videos'} from <b>{name(op.tag)}</b> to:
                </>
              )}
            </p>
            <input className={styles.dialogInput} value={text} autoFocus spellCheck={false} onChange={(e) => setText(e.target.value)} />
            {to && exists && to !== op.tag && op.op === 'rename' && <p className={styles.hint}>{name(to)} already exists — they will be merged.</p>}
          </>
        )}
        {op.op === 'merge' && (
          <>
            <p className={styles.dialogText}>
              Merge <b>{name(op.tag)}</b> (and its {sub}) into:
            </p>
            <div className={styles.dialogInput}>
              <TagInput kind={kind} value={target} onChange={setTarget} single autoFocus placeholder={`target ${noun}…`} onSubmit={() => void submit()} />
            </div>
          </>
        )}
        <ModalActions>
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" disabled={invalid || busy} data-primary={op.op !== 'delete' || undefined} data-danger={op.op === 'delete' || undefined}>
            {op.op === 'branch' ? 'Branch' : TITLES[op.op]}
          </button>
        </ModalActions>
      </form>
    </Modal>
  )
}
