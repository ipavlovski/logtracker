import type { SyntheticEvent } from 'react'
import { createPortal } from 'react-dom'
import { Modal, ModalActions } from '../../../components/Modal/Modal.tsx'

const stop = (e: SyntheticEvent) => e.stopPropagation()

/**
 * Asks before a tag or a project that doesn't exist yet is made: a name typed slightly wrong would otherwise become a
 * new one without a word. Enter makes it, Escape doesn't (the field keeps what was typed). Drawn over everything (another dialog too), and what happens
 * in it stays in it: the field that asked doesn't take the clicks and keys as its own.
 */
export function ConfirmNew({ kind, name, onYes, onNo }: { kind: 'tag' | 'project'; name: string; onYes: () => void; onNo: () => void }) {
  return createPortal(
    <div onClick={stop} onMouseDown={stop} onKeyDown={stop} onDoubleClick={stop}>
      <Modal title={`New ${kind}`} onClose={onNo}>
        <p>
          There is no {kind}{' '}
          <b>
            {kind === 'tag' ? '#' : ''}
            {name}
          </b>{' '}
          yet. Create it?
        </p>
        <ModalActions>
          <button type="button" onClick={onNo}>
            Cancel
          </button>
          <button type="button" data-primary autoFocus onClick={onYes}>
            Create <kbd>Enter</kbd>
          </button>
        </ModalActions>
      </Modal>
    </div>,
    document.body,
  )
}
