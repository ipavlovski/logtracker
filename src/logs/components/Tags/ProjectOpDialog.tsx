import { useState } from 'react'
import { isUnderProject, PROJECT_SEP } from '../../../../shared/logs/projects.ts'
import { Modal, ModalActions } from '../../../components/Modal/Modal.tsx'
import { useStore } from '../../../state/store.ts'
import { api, unwrap } from '../../api.ts'
import { emitChange } from '../../state/bus.ts'
import { closeProjectTabs, renameProjectTabs } from '../../state/panes.ts'
import { useProjects } from '../../state/projects.ts'
import { notify } from '../../state/ui.ts'
import { cleanProject, isNewProject, ProjectInput } from '../ProjectInput/ProjectInput.tsx'
import { projectOpStore, startProjectOp, type ProjectOp } from './tagOps.ts'
import styles from './Tags.module.css'

export function ProjectOpDialog() {
  const op = useStore(projectOpStore, (s) => s)
  if (!op) return null
  return <Dialog key={`${op.op}:${op.project}`} op={op} />
}

const TITLES = { rename: 'Rename project', merge: 'Merge project', move: 'Move entries', delete: 'Delete project' }

function Dialog({ op }: { op: ProjectOp }) {
  const projects = useProjects()
  const [text, setText] = useState(op.op === 'rename' ? op.project : op.op === 'move' ? `${op.project}${PROJECT_SEP}` : '')
  const [busy, setBusy] = useState(false)
  const moved = op.op === 'move' ? op.entryIds.length : 0
  const close = () => startProjectOp(null)

  const to = cleanProject(text)
  const same = to.toLowerCase() === op.project.toLowerCase()
  const exists = !!to && !isNewProject(projects, to)
  const inside = !same && isUnderProject(to, op.project)
  // A rename may change only the case.
  const invalid = op.op === 'delete' ? false : !to || (op.op === 'rename' ? to === op.project || inside : op.op === 'merge' ? same || inside || !exists : same)

  const submit = async () => {
    if (invalid || busy) return
    setBusy(true)
    try {
      if (op.op === 'delete') {
        await unwrap(api.projects.delete.$post({ json: { project: op.project } }))
        closeProjectTabs(op.project)
      } else if (op.op === 'move') {
        await unwrap(api.projects.assign.$post({ json: { to, entryIds: op.entryIds } }))
      } else {
        const { project } = await unwrap((op.op === 'merge' ? api.projects.merge : api.projects.rename).$post({ json: { from: op.project, to } }))
        renameProjectTabs(op.project, project)
      }
      emitChange()
      close()
    } catch (err) {
      notify((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <Modal title={TITLES[op.op]} onClose={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <p className={styles.dialogText}>
          {op.op === 'delete' ? (
            <>
              Take <b>{op.project}</b> and its sub-projects off every entry and task? The entries and tasks themselves are kept.
            </>
          ) : op.op === 'rename' ? (
            <>
              New path for <b>{op.project}</b> (sub-projects and tasks move along).
            </>
          ) : op.op === 'merge' ? (
            <>
              Merge <b>{op.project}</b> (with its sub-projects and tasks) into:
            </>
          ) : (
            <>
              Move {moved} selected {moved === 1 ? 'entry' : 'entries'} to:
            </>
          )}
        </p>
        {(op.op === 'rename' || op.op === 'move') && <input className={styles.dialogInput} value={text} aria-label="Project" autoFocus spellCheck={false} onChange={(e) => setText(e.target.value)} />}
        {op.op === 'merge' && (
          <div className={styles.projectField}>
            <ProjectInput value={text} onChange={(p) => setText(p ?? '')} placeholder="target project…" live autoFocus />
          </div>
        )}
        {op.op === 'rename' && exists && !same && !inside && <p className={styles.hint}>{to} already exists — the projects will be merged.</p>}
        {(inside || (op.op === 'merge' && same)) && op.op !== 'move' && <p className={styles.hint}>A project can’t go into itself.</p>}
        {op.op === 'merge' && to && !exists && <p className={styles.hint}>No project has this path.</p>}
        <ModalActions>
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" disabled={invalid || busy} data-primary={op.op !== 'delete' || undefined} data-danger={op.op === 'delete' || undefined}>
            {TITLES[op.op].split(' ')[0]}
          </button>
        </ModalActions>
      </form>
    </Modal>
  )
}
