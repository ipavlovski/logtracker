import { memo, useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from 'react'
import type { NodeDTO } from '../../../../shared/logs/types.ts'
import { AutoTextarea } from '../AutoTextarea/AutoTextarea.tsx'
import { ImageGallery } from '../ImageGallery/ImageGallery.tsx'
import { Markdown } from '../Markdown/Markdown.tsx'
import { mediaFiles, pasteMedia } from '../../media.ts'
import { useDayApi, type FocusTarget } from './dayContext.ts'
import styles from './Journal.module.css'

interface Props {
  node: NodeDTO
  /** Set while this node is being edited. */
  editing: Extract<FocusTarget, { kind: 'node' }> | null
  find: string
  flash: boolean
}

export const NodeBlock = memo(function NodeBlock({ node, editing, find, flash }: Props) {
  const day = useDayApi()
  const [dragOver, setDragOver] = useState(false)

  const onDrop = (e: DragEvent) => {
    const files = mediaFiles(e.dataTransfer.files)
    setDragOver(false)
    if (!files.length) return
    e.preventDefault()
    day.uploadImages(node.id, files)
  }

  return (
    <div
      className={`${styles.node} ${node.archived ? styles.archived : ''} ${flash ? styles.flash : ''} ${dragOver ? styles.dragOver : ''}`}
      data-reveal={node.id}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setDragOver(true)
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}
    >
      <div className={styles.nodeBody}>
        {editing ? (
          <NodeEditor node={node} target={editing} />
        ) : (
          <div
            className={styles.nodeView}
            onClick={(e) => {
              if ((e.target as HTMLElement).closest('a, button')) return
              if (window.getSelection()?.toString()) return // let the user select text
              day.focusTo({ kind: 'node', nodeId: node.id, caret: 'end' })
            }}
          >
            {node.content ? <Markdown source={node.content} highlight={find} /> : !node.images.length && <span className={styles.placeholder}>…</span>}
          </div>
        )}
        {node.images.length > 0 && (
          <ImageGallery
            images={node.images}
            activeId={node.activeImageId}
            onActivate={(id) => day.updateNode(node.id, { activeImageId: id })}
            onDelete={(id) => day.deleteImage(node.id, id)}
            onReorder={(ids) => day.reorderImages(node.id, ids)}
          />
        )}
      </div>
      <div className={styles.rowActions}>
        <button title={node.archived ? 'Unarchive' : 'Archive'} onClick={() => day.updateNode(node.id, { archived: !node.archived })}>
          {node.archived ? '↺' : '▣'}
        </button>
        <button title="Delete node" onClick={() => day.deleteNode(node.id)}>
          ×
        </button>
      </div>
    </div>
  )
})

/** How long after the last keystroke a node or title being edited is saved. */
export const AUTOSAVE_MS = 1500

/** Lines starting with ``` before the caret: an odd count means the caret is inside a code block. */
const insideFence = (text: string) => text.split('\n').filter((l) => l.startsWith('```')).length % 2 === 1

function NodeEditor({ node, target }: { node: NodeDTO; target: Extract<FocusTarget, { kind: 'node' }> }) {
  const day = useDayApi()
  const [draft, setDraft] = useState(node.content)
  const ref = useRef<HTMLTextAreaElement>(null)
  const draftRef = useRef(draft)
  draftRef.current = draft
  // Set once the node was merged/split away, so the unmount commit does not resurrect it.
  const consumed = useRef(false)
  const dayRef = useRef(day)
  dayRef.current = day

  // One key for this stretch of editing: its saves undo as one step.
  const join = useRef(`node:${node.id}:${Date.now()}`).current
  const commit = () => {
    if (!consumed.current) dayRef.current.updateNode(node.id, { content: draftRef.current }, join)
  }

  // Edits are pushed when editing ends, and a moment after the typing pauses, so a crash loses seconds, not the text.
  useEffect(() => commit, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const t = setTimeout(commit, AUTOSAVE_MS)
    return () => clearTimeout(t)
  }, [draft]) // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus({ preventScroll: false })
    const pos = target.caret === 'start' ? 0 : target.caret === 'end' ? el.value.length : target.caret
    el.setSelectionRange(pos, pos)
  }, [target.n]) // eslint-disable-line react-hooks/exhaustive-deps

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget
    const { selectionStart: s, selectionEnd: t, value } = el
    const plain = !e.ctrlKey && !e.metaKey && !e.altKey
    if (e.key === 'Enter' && plain && !e.shiftKey && !e.nativeEvent.isComposing) {
      if (insideFence(value.slice(0, s))) return
      e.preventDefault()
      consumed.current = true
      day.split(node, value.slice(0, s), value.slice(t))
    } else if (e.key === 'Backspace' && plain && s === 0 && t === 0) {
      if (day.backspaceAtStart(node, value)) {
        e.preventDefault()
        consumed.current = true
      }
    } else if (e.key === 'ArrowUp' && plain && !e.shiftKey && s === t && !value.slice(0, s).includes('\n')) {
      e.preventDefault()
      day.navigate({ entryId: node.entryId, nodeId: node.id }, -1)
    } else if (e.key === 'ArrowDown' && plain && !e.shiftKey && s === t && !value.slice(t).includes('\n')) {
      e.preventDefault()
      day.navigate({ entryId: node.entryId, nodeId: node.id }, 1)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      el.blur()
    }
  }

  const onPaste = (e: ClipboardEvent) => pasteMedia(e, (files) => day.uploadImages(node.id, files))

  return (
    <AutoTextarea
      ref={ref}
      className={styles.editor}
      value={draft}
      spellCheck={false}
      placeholder="Write… (Enter: new node, Shift+Enter: line break, paste images and videos)"
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
      onFocus={() => day.touch(node.entryId)}
      onBlur={() => {
        commit()
        // Switching windows keeps the editor open; clicking elsewhere in the app closes it.
        if (document.hasFocus()) day.blurNode(node.id)
      }}
    />
  )
}
