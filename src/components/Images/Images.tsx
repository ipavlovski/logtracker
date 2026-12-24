import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { formatJournalDate } from '../../../shared/dates.ts'
import { isVideo, type BoardDTO, type BoardItemDTO, type BoardItemPatch, type FiledImages } from '../../../shared/logs/types.ts'
import { useFetch } from '../../hooks/useFetch.ts'
import { api, unwrap } from '../../logs/api.ts'
import { mediaFiles, pasteMedia } from '../../logs/media.ts'
import { requestReveal } from '../../logs/state/journal.ts'
import { openDate } from '../../logs/state/panes.ts'
import { uploadForm } from '../../logs/thumbs.ts'
import { useHistoryTick } from '../../state/history.ts'
import { useTabActive } from '../../state/tabActive.ts'
import { inform, notify, openTab } from '../../state/ui.ts'
import { Menu, type MenuItem } from '../Menu/Menu.tsx'
import { TagCell } from '../Taxonomy/Taxonomy.tsx'
import { FileImages } from './FileImages.tsx'
import { addedDays } from './filing.ts'
import { FromLogs } from './FromLogs.tsx'
import { align, bounds, boxOf, fit, intersects, pack, sameHeight, scale, zoomAt, type Box, type View } from './layout.ts'
import styles from './Images.module.css'

// The Images tab: boards of reference images, laid out by hand on a canvas without edges. Paste or drop images, gifs
// and videos, or pull in images of Logs entries; pan with the middle button (or Space and drag), zoom with the wheel,
// drag to move, drag the corner to size, right-click to arrange, turn or file them as an entry in Logs. Every change is a step that Ctrl+Z takes back (server/lib/undo.ts).
// The images are plain elements in one layer that is moved and scaled as a whole; only those in view are drawn.

const LAST_BOARD = 'logtracker.images.board'
const viewKey = (boardId: string) => `logtracker.images.view.${boardId}`
const GAP = 16

function storedView(boardId: string): View | null {
  try {
    const v = JSON.parse(localStorage.getItem(viewKey(boardId)) ?? 'null') as View | null
    return v && [v.tx, v.ty, v.k].every(Number.isFinite) && v.k > 0 ? v : null
  } catch {
    return null
  }
}

type Drag =
  | { kind: 'pan'; sx: number; sy: number; view: View }
  | { kind: 'move'; sx: number; sy: number; dx: number; dy: number; moved: boolean; clicked: string | null }
  | { kind: 'size'; sx: number; f: number; from: Box }
  | { kind: 'marquee'; sx: number; sy: number; x: number; y: number; add: boolean }

/**
 * Puts an image on the system clipboard, as it is stored (not flipped, turned or greyed as on the board): a PNG, the
 * one image type the clipboard takes. Of a gif or a video, its still.
 */
function copyImage(item: BoardItemDTO): Promise<void> {
  const src = isVideo(item) ? item.thumbUrl : item.url
  if (!src) return Promise.reject(new Error('a video without a still has no image to copy'))
  const png = async () => {
    const res = await fetch(src)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const blob = await res.blob()
    if (blob.type === 'image/png') return blob
    const bitmap = await createImageBitmap(blob)
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
    bitmap.close()
    return canvas.convertToBlob({ type: 'image/png' })
  }
  // Given as a promise, so the write starts within the key press that asked for it.
  return navigator.clipboard.write([new ClipboardItem({ 'image/png': png() })])
}

export function Images() {
  const active = useTabActive()
  const history = useHistoryTick()
  const [version, setVersion] = useState(0)
  const reload = () => setVersion((n) => n + 1)
  const boards = useFetch(`boards|${version}`, (signal) => unwrap(api.boards.$get({}, { init: { signal } })))
  const [picked, setPicked] = useState(() => localStorage.getItem(LAST_BOARD))
  const list = boards.data?.boards ?? []
  const board = list.find((b) => b.id === picked) ?? list[0]
  const pick = (id: string) => {
    localStorage.setItem(LAST_BOARD, id)
    setPicked(id)
  }

  const addBoard = (title: string) =>
    unwrap(api.boards.$post({ json: { title } })).then(
      (b) => {
        pick(b.id)
        reload()
      },
      (err: Error) => notify(err.message),
    )

  return (
    <div className={styles.frame}>
      <BoardTabs boards={list} current={board?.id} onPick={pick} onAdd={addBoard} onChanged={reload} />
      {boards.error ? (
        <p className={styles.note}>{boards.error.message}</p>
      ) : !boards.data ? null : !board ? (
        <div className={styles.note}>
          <p>Boards hold reference images side by side, placed and sized by hand: paste or drop images, gifs and videos, or pull in images from your Logs entries.</p>
          <button data-primary onClick={() => void addBoard('Board 1')}>
            New board
          </button>
        </div>
      ) : (
        <Canvas key={board.id} board={board} active={active} history={history} onCount={reload} />
      )}
    </div>
  )
}

function BoardTabs({ boards, current, onPick, onAdd, onChanged }: { boards: BoardDTO[]; current?: string; onPick: (id: string) => void; onAdd: (title: string) => void; onChanged: () => void }) {
  const [renaming, setRenaming] = useState<string | null>(null)
  const rename = (b: BoardDTO, title: string) => {
    setRenaming(null)
    if (!title.trim() || title.trim() === b.title) return
    unwrap(api.boards[':id'].$patch({ param: { id: b.id }, json: { title } })).then(onChanged, (err: Error) => notify(err.message))
  }
  const remove = (b: BoardDTO) => unwrap(api.boards[':id'].$delete({ param: { id: b.id } })).then(onChanged, (err: Error) => notify(err.message))
  return (
    <nav className={styles.boards} aria-label="Boards">
      {boards.map((b) =>
        renaming === b.id ? (
          <input key={b.id} className={styles.boardName} defaultValue={b.title} autoFocus onBlur={(e) => rename(b, e.target.value)} onKeyDown={(e) => (e.key === 'Enter' ? e.currentTarget.blur() : e.key === 'Escape' && setRenaming(null))} aria-label="Board name" />
        ) : (
          <span key={b.id} className={`${styles.board} ${b.id === current ? styles.current : ''}`}>
            <button onClick={() => onPick(b.id)} onDoubleClick={() => setRenaming(b.id)} title={`${b.title}: ${b.count} image${b.count === 1 ? '' : 's'} (double-click to rename)`}>
              {b.title}
            </button>
            {b.id === current && (
              <button className={styles.boardClose} onClick={() => void remove(b)} title="Delete this board (Ctrl+Z brings it back)" aria-label={`Delete ${b.title}`}>
                ×
              </button>
            )}
          </span>
        ),
      )}
      <button className={styles.boardAdd} onClick={() => onAdd(`Board ${boards.length + 1}`)} title="New board">
        +
      </button>
    </nav>
  )
}

function Canvas({ board, active, history, onCount }: { board: BoardDTO; active: boolean; history: number; onCount: () => void }) {
  const stage = useRef<HTMLDivElement>(null)
  const { data, error } = useFetch(`board|${board.id}`, (signal) => unwrap(api.boards[':id'].$get({ param: { id: board.id } }, { init: { signal } })))
  const [items, setItems] = useState<BoardItemDTO[]>([])
  useEffect(() => {
    if (data) setItems(data.items)
  }, [data])
  const [sel, setSel] = useState<Set<string>>(new Set())
  // After an undo or redo, what was selected may be gone.
  useEffect(() => setSel(new Set()), [history])
  const [view, setView] = useState<View>(() => storedView(board.id) ?? { tx: 0, ty: 0, k: 1 })
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [drag, setDrag] = useState<Drag | null>(null)
  const [grey, setGrey] = useState(false)
  const [fromLogs, setFromLogs] = useState(false)
  const [busy, setBusy] = useState(0)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  /** The images being filed as an entry. */
  const [filing, setFiling] = useState<BoardItemDTO[] | null>(null)
  // Shapes of images stored without their size, measured as they load.
  const [measured, setMeasured] = useState<Record<string, number>>({})
  const space = useRef(false)
  const fitted = useRef(storedView(board.id) != null)

  useEffect(() => {
    const el = stage.current!
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    const t = setTimeout(() => localStorage.setItem(viewKey(board.id), JSON.stringify(view)), 300)
    return () => clearTimeout(t)
  }, [view, board.id])

  const boxes = useMemo(() => new Map(items.map((i) => [i.id, boxOf(i, measured[i.id])])), [items, measured])
  const box = (id: string) => boxes.get(id)!
  const selected = useMemo(() => items.filter((i) => sel.has(i.id)), [items, sel])
  const movable = useMemo(() => selected.filter((i) => !i.locked), [selected])
  const sized = (list: BoardItemDTO[]) => list.map((i) => ({ id: i.id, ...box(i.id) }))

  const fitTo = useCallback(
    (list: BoardItemDTO[]) => {
      const b = bounds(list.map((i) => boxes.get(i.id)!).filter(Boolean))
      if (b && size.w && size.h) setView(fit(b, size.w, size.h))
    },
    [boxes, size],
  )
  // A board opened for the first time shows everything on it.
  useEffect(() => {
    if (fitted.current || !data || !size.w) return
    fitted.current = true
    if (data.items.length) fitTo(data.items)
    else setView({ tx: size.w / 2, ty: size.h / 2, k: 1 })
  }, [data, size, fitTo])

  const load = () => unwrap(api.boards[':id'].$get({ param: { id: board.id } }))
  const fail = (err: Error) => {
    notify(err.message)
    void load().then((d) => setItems(d.items), () => {})
  }
  /** Reads again which images are filed, and nothing else: a move may still be on its way to the server. */
  const refreshFiled = () =>
    void load().then(
      (d) => {
        const filed = new Map(d.items.map((i) => [i.id, i.filed]))
        setItems((l) => l.map((i) => ({ ...i, filed: filed.get(i.id) ?? null })))
      },
      () => {},
    )
  /** Applies changes here at once and saves them as one step. */
  const change = (patches: BoardItemPatch[]) => {
    const real = patches.filter((p) => Object.keys(p).length > 1)
    if (!real.length) return
    const by = new Map(real.map((p) => [p.id, p]))
    setItems((l) => l.map((i) => (by.has(i.id) ? { ...i, ...by.get(i.id) } : i)))
    unwrap(api.boards[':id'].items.$patch({ param: { id: board.id }, json: { items: real } })).catch(fail)
  }
  const remove = () => {
    if (!sel.size) return
    const ids = [...sel]
    setItems((l) => l.filter((i) => !sel.has(i.id)))
    setSel(new Set())
    unwrap(api.boards[':id'].items.remove.$post({ param: { id: board.id }, json: { ids } })).then(onCount, fail)
  }

  /** Screen point (relative to the stage) → board point. */
  const toBoard = (sx: number, sy: number) => ({ x: (sx - view.tx) / view.k, y: (sy - view.ty) / view.k })
  const local = (e: { clientX: number; clientY: number }) => {
    const r = stage.current!.getBoundingClientRect()
    return { sx: e.clientX - r.left, sy: e.clientY - r.top }
  }
  const centre = () => toBoard(size.w / 2, size.h / 2)

  const addFiles = async (files: File[], at = centre()) => {
    const media = files.filter((f) => /^(image|video)\//.test(f.type))
    if (!media.length) return
    setBusy((n) => n + media.length)
    let x = at.x
    const made: BoardItemDTO[] = []
    for (const file of media) {
      try {
        const form = { ...(await uploadForm(file)), x: String(x), y: String(at.y) } as unknown as Parameters<(typeof api.boards)[':id']['items']['$post']>[0]['form']
        const item = await unwrap(api.boards[':id'].items.$post({ param: { id: board.id }, form }))
        made.push(item)
        setItems((l) => [...l, item])
        x += item.w + GAP
      } catch (err) {
        notify(`${file.name}: ${(err as Error).message}`)
      } finally {
        setBusy((n) => n - 1)
      }
    }
    if (made.length) {
      setSel(new Set(made.map((i) => i.id)))
      onCount()
    }
  }

  const addFromLogs = (imageIds: string[]) => {
    const at = centre()
    unwrap(api.boards[':id'].items['from-logs'].$post({ param: { id: board.id }, json: { imageIds, x: at.x, y: at.y } })).then((r) => {
      setItems((l) => [...l, ...r.items])
      setSel(new Set(r.items.map((i) => i.id)))
      onCount()
    }, fail)
  }

  // Pasting into the tab (not into a text box) adds what was pasted at the middle of the view.
  useEffect(() => {
    if (!active || fromLogs) return
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t?.closest('input, textarea, select, [contenteditable="true"]') || document.querySelector('[role="dialog"], [role="menu"]')) return
      pasteMedia(e, (files) => void addFiles(files))
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  })

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    const p = local(e)
    const at = toBoard(p.sx, p.sy)
    const files = mediaFiles(e.dataTransfer.files)
    if (files.length) return void addFiles(files, at)
    // An image dragged from a web page comes as its address.
    const url = e.dataTransfer.getData('text/uri-list').split('\n').find((l) => /^https?:/.test(l))
    if (!url) return
    // Read by the server: most sites do not let a page other than their own read their images.
    setBusy((n) => n + 1)
    fetch(`/api/logs/boards/fetch?url=${encodeURIComponent(url)}`)
      .then(async (r) => (r.ok ? r.blob() : Promise.reject(new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `HTTP ${r.status}`))))
      .then((blob) => addFiles([new File([blob], decodeURIComponent(url.split('/').pop()?.split(/[?#]/)[0] || 'image'), { type: blob.type })], at))
      .catch((err: Error) => notify(`That image could not be fetched: ${err.message}. Save it, or copy it, and paste it here.`))
      .finally(() => setBusy((n) => n - 1))
  }

  // Wheel zooms about the pointer (a listener of its own: React's is passive and could not stop the page scrolling).
  useEffect(() => {
    const el = stage.current!
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      setView((v) => zoomAt(v, e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const onPointerDown = (e: ReactPointerEvent) => {
    const target = e.target as HTMLElement
    if (target.closest('button, input')) return
    // The right button only opens the menu (onContextMenu).
    if (e.button === 2) return
    const { sx, sy } = local(e)
    stage.current!.setPointerCapture(e.pointerId)
    if (e.button === 1 || (e.button === 0 && space.current)) {
      e.preventDefault()
      return setDrag({ kind: 'pan', sx, sy, view })
    }
    if (e.button !== 0) return
    if (target.dataset.handle) {
      const from = bounds(sized(movable))
      return from && setDrag({ kind: 'size', sx, f: 1, from })
    }
    const id = target.closest<HTMLElement>('[data-item]')?.dataset.item
    if (!id) return setDrag({ kind: 'marquee', sx, sy, x: sx, y: sy, add: e.shiftKey })
    if (e.shiftKey) {
      const next = new Set(sel)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return setSel(next)
    }
    const already = sel.has(id)
    if (!already) setSel(new Set([id]))
    // A click on one of several selected picks it alone, on release, unless it was a drag.
    setDrag({ kind: 'move', sx, sy, dx: 0, dy: 0, moved: false, clicked: already && sel.size > 1 ? id : null })
  }
  const onPointerMove = (e: ReactPointerEvent) => {
    if (!drag) return
    const { sx, sy } = local(e)
    if (drag.kind === 'pan') setView({ ...drag.view, tx: drag.view.tx + sx - drag.sx, ty: drag.view.ty + sy - drag.sy })
    else if (drag.kind === 'move') {
      const dx = (sx - drag.sx) / view.k
      const dy = (sy - drag.sy) / view.k
      setDrag({ ...drag, dx, dy, moved: drag.moved || Math.hypot(sx - drag.sx, sy - drag.sy) > 3 })
    } else if (drag.kind === 'size') setDrag({ ...drag, f: Math.max(0.05, (drag.from.w + (sx - drag.sx) / view.k) / drag.from.w) })
    else setDrag({ ...drag, x: sx, y: sy })
  }
  const onPointerUp = () => {
    const d = drag
    setDrag(null)
    if (!d) return
    if (d.kind === 'move') {
      if (!d.moved) return void (d.clicked && setSel(new Set([d.clicked])))
      change(items.filter((i) => sel.has(i.id) && !i.locked).map((i) => ({ id: i.id, x: i.x + d.dx, y: i.y + d.dy })))
    } else if (d.kind === 'size') {
      if (Math.abs(d.f - 1) > 0.001) change(scale(sized(movable), d.f))
    } else if (d.kind === 'marquee') {
      const a = toBoard(Math.min(d.sx, d.x), Math.min(d.sy, d.y))
      const b = toBoard(Math.max(d.sx, d.x), Math.max(d.sy, d.y))
      const rect = { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y }
      const hit = rect.w * view.k < 3 && rect.h * view.k < 3 ? [] : items.filter((i) => !i.locked && intersects(box(i.id), rect)).map((i) => i.id)
      setSel(new Set(d.add ? [...sel, ...hit] : hit))
    }
  }

  const restack = (front: boolean) => {
    const zs = items.map((i) => i.z)
    const order = [...selected].sort((a, b) => a.z - b.z)
    change(order.map((i, n) => ({ id: i.id, z: front ? Math.max(...zs) + 1 + n : Math.min(...zs) - order.length + n })))
  }
  const each = (f: (i: BoardItemDTO) => Omit<BoardItemPatch, 'id'>) => change(selected.map((i) => ({ id: i.id, ...f(i) })))
  const arrange = (f: (list: ReturnType<typeof sized>) => BoardItemPatch[]) => change(f(sized(movable)))

  // Keys, while the tab is the open one and no text box has the caret.
  useEffect(() => {
    if (!active) return
    const typing = (e: KeyboardEvent) => (e.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable="true"]') || document.querySelector('[role="dialog"], [role="menu"]')
    const down = (e: KeyboardEvent) => {
      if (typing(e)) return
      if (e.code === 'Space') {
        space.current = true
        e.preventDefault()
        return
      }
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.code === 'KeyA') {
        e.preventDefault()
        setSel(new Set(items.map((i) => i.id)))
      } else if (mod && e.code === 'KeyC' && !e.shiftKey && !e.altKey && selected.length && !window.getSelection()?.toString()) {
        // The selected image, to the clipboard (text selected on the page is copied as usual instead).
        e.preventDefault()
        const item = [...selected].sort((a, b) => b.z - a.z)[0]!
        copyImage(item).then(
          () => inform(selected.length > 1 ? `Copied the top one of the ${selected.length} selected (the clipboard holds one image).` : isVideo(item) ? 'Copied the video’s still image.' : 'Copied the image.'),
          (err: Error) => notify(`The image could not be copied: ${err.message}`),
        )
      } else if (mod || e.altKey) return
      else if (e.key === 'Delete' || e.key === 'Backspace') remove()
      else if (e.key === 'Escape') setSel(new Set())
      else if (e.code === 'KeyF') fitTo(selected.length ? selected : items)
      else if (e.code === 'KeyP') arrange(pack)
      else if (e.code === 'KeyG') setGrey((g) => !g)
      else if (e.key.startsWith('Arrow') && movable.length) {
        e.preventDefault()
        const step = (e.shiftKey ? 10 : 1) / view.k
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
        change(movable.map((i) => ({ id: i.id, x: i.x + dx, y: i.y + dy })))
      }
    }
    const up = (e: KeyboardEvent) => e.code === 'Space' && (space.current = false)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  })

  // The right-click menu: for the selection, or the image under the pointer when it is not part of it.
  const onContextMenu = (e: MouseEvent) => {
    e.preventDefault()
    const target = e.target as HTMLElement
    const id = target.closest<HTMLElement>('[data-item]')?.dataset.item
    if (!id && !target.dataset.handle) return
    if (id && !sel.has(id)) setSel(new Set([id]))
    setDrag(null)
    // An entry deleted in Logs meanwhile leaves its images to be filed again.
    refreshFiled()
    setMenu({ x: e.clientX, y: e.clientY })
  }
  const allLocked = selected.length > 0 && selected.every((i) => i.locked)
  const unfiled = selected.filter((i) => !i.filed)
  const filedIn = selected.find((i) => i.filed)?.filed
  const showEntry = ({ entryId, date }: FiledImages) => {
    openTab('logs')
    openDate(date, { focus: true })
    requestReveal({ date, entryId, mode: 'flash' })
  }
  const onFiled = (made: FiledImages, removed: boolean) => {
    if (removed) {
      const gone = new Set(filing?.map((i) => i.id))
      setItems((l) => l.filter((i) => !gone.has(i.id)))
      setSel(new Set())
    } else refreshFiled()
    onCount()
    inform(`Filed under ${formatJournalDate(made.date)}.`, { label: 'Show', run: () => showEntry(made) })
  }
  const days = addedDays(selected).map((d) => formatJournalDate(d.date))
  const menuHeading = `${selected.length > 1 ? `${selected.length} images · added` : 'Added'} ${days.length > 1 ? `${days[0]} – ${days.at(-1)}` : days[0]}`
  const menuGroups: MenuItem[][] = [
    [
      ...(unfiled.length ? [{ label: unfiled.length < selected.length ? `File the ${unfiled.length} not filed yet…` : 'File as entry…', title: 'Make an entry in Logs that holds them, under the day they were added', run: () => setFiling(unfiled) }] : []),
      ...(filedIn && !unfiled.length ? [{ label: 'Show in Logs', title: `Filed under ${formatJournalDate(filedIn.date)}`, run: () => showEntry(filedIn) }] : []),
    ],
    movable.length > 1
      ? [
          { label: 'Pack', keys: 'P', title: 'Pack the selection into a tight block', run: () => arrange(pack) },
          { label: 'Align left', title: 'Line the selection up on its left edge', run: () => arrange((l) => align(l, 'left')) },
          { label: 'Align top', title: 'Line the selection up on its top edge', run: () => arrange((l) => align(l, 'top')) },
          { label: 'Same height', title: 'Give the selection one height', run: () => arrange(sameHeight) },
        ]
      : [],
    [
      { label: 'Rotate left', run: () => each((i) => ({ rotation: (i.rotation - 90 + 360) % 360 })) },
      { label: 'Rotate right', run: () => each((i) => ({ rotation: (i.rotation + 90) % 360 })) },
      { label: 'Flip horizontally', run: () => each((i) => ({ flipX: !i.flipX })) },
      { label: 'Flip vertically', run: () => each((i) => ({ flipY: !i.flipY })) },
    ],
    [
      { label: 'Bring to front', run: () => restack(true) },
      { label: 'Send to back', run: () => restack(false) },
      { label: allLocked ? 'Unlock' : 'Lock', title: allLocked ? 'Let it be moved again' : 'Keep it where it is: dragging and the selection box pass over it', run: () => each(() => ({ locked: !allLocked })) },
    ],
    [{ label: 'Delete', keys: 'Del', title: 'Take off the board (Ctrl+Z brings it back)', danger: true, run: remove }],
  ]

  // What is drawn: the images in view, as they are being dragged.
  const live = (i: BoardItemDTO): Box => {
    const b = box(i.id)
    if (!drag || !sel.has(i.id) || i.locked) return b
    if (drag.kind === 'move') return { ...b, x: b.x + drag.dx, y: b.y + drag.dy }
    if (drag.kind === 'size') return { x: drag.from.x + (b.x - drag.from.x) * drag.f, y: drag.from.y + (b.y - drag.from.y) * drag.f, w: b.w * drag.f, h: b.h * drag.f }
    return b
  }
  const margin = 200 / view.k
  const seen: Box = { x: -view.tx / view.k - margin, y: -view.ty / view.k - margin, w: size.w / view.k + 2 * margin, h: size.h / view.k + 2 * margin }
  const drawn = [...items].sort((a, b) => a.z - b.z || a.id.localeCompare(b.id)).filter((i) => intersects(live(i), seen))
  const selBox = bounds(movable.map(live))
  const dpr = window.devicePixelRatio || 1

  return (
    <>
      <div className={styles.tools}>
        <label className={styles.tool} title="Add images, gifs or videos from files (or paste them, or drop them on the board)">
          + Add
          <input type="file" accept="image/*,video/*" multiple hidden onChange={(e) => (void addFiles([...(e.target.files ?? [])]), (e.target.value = ''))} />
        </label>
        <button onClick={() => setFromLogs(true)} title="Pull in images from your Logs entries (the same files, not copies)">
          From Logs…
        </button>
        <button onClick={() => fitTo(selected.length ? selected : items)} disabled={!items.length} title="Show everything, or the selection (F)">
          Fit
        </button>
        <button className={grey ? styles.on : ''} onClick={() => setGrey((g) => !g)} title="Show the board in greyscale, to compare values (G)">
          Grey
        </button>
        {busy > 0 && <span className={styles.muted}>adding {busy}…</span>}
        <TagCell kind="board" id={board.id} tags={board.tags} area={board.area} onChanged={onCount} always />
        <span className={styles.spacer} />
        {selected.length > 0 && (
          <span className={styles.muted} title="Right-click the images to arrange, turn, file or delete them">
            {selected.length} selected
          </span>
        )}
        <span className={styles.muted} title="Zoom: wheel. Pan: middle button, or Space and drag.">
          {Math.round(view.k * 100)}%
        </span>
      </div>
      <div
        ref={stage}
        className={`${styles.stage} ${drag?.kind === 'pan' ? styles.panning : ''} ${grey ? styles.grey : ''}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => setDrag(null)}
        onDoubleClick={(e) => {
          const id = (e.target as HTMLElement).closest<HTMLElement>('[data-item]')?.dataset.item
          const item = items.find((i) => i.id === id)
          if (item) fitTo([item])
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={onDrop}
        onAuxClick={(e) => e.preventDefault()}
        onContextMenu={onContextMenu}
      >
        <div className={styles.layer} style={{ transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.k})` }}>
          {drawn.map((i) => {
            const b = live(i)
            const style: CSSProperties = { left: b.x, top: b.y, width: b.w, height: b.h, transform: `rotate(${i.rotation}deg) scale(${i.flipX ? -1 : 1}, ${i.flipY ? -1 : 1})` }
            // The small still while the image is small on screen.
            const src = i.thumbUrl && b.w * view.k * dpr < 420 ? i.thumbUrl : i.url
            const onSize = (w: number, h: number) => !(i.width && i.height) && w > 0 && measured[i.id] === undefined && setMeasured((m) => ({ ...m, [i.id]: h / w }))
            return (
              <div key={i.id} data-item={i.id} className={`${styles.item} ${sel.has(i.id) ? styles.selected : ''} ${i.locked ? styles.locked : ''}`} style={{ ...style, '--o': `${2 / view.k}px` } as CSSProperties}>
                {isVideo(i) && src === i.url ? (
                  <video src={i.url} muted loop autoPlay playsInline draggable={false} onLoadedMetadata={(e) => onSize(e.currentTarget.videoWidth, e.currentTarget.videoHeight)} />
                ) : (
                  <img src={src} alt="" draggable={false} decoding="async" onLoad={(e) => src === i.url && onSize(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)} />
                )}
              </div>
            )
          })}
          {selBox && movable.length > 0 && (
            <div className={styles.selBox} style={{ left: selBox.x, top: selBox.y, width: selBox.w, height: selBox.h, '--o': `${1 / view.k}px`, '--h': `${12 / view.k}px` } as CSSProperties}>
              <span data-handle="size" title="Drag to size" />
            </div>
          )}
        </div>
        {drag?.kind === 'marquee' && <div className={styles.marquee} style={{ left: Math.min(drag.sx, drag.x), top: Math.min(drag.sy, drag.y), width: Math.abs(drag.x - drag.sx), height: Math.abs(drag.y - drag.sy) }} />}
        {error && <p className={styles.hint}>{error.message}</p>}
        {data && !items.length && !busy && <p className={styles.hint}>Paste or drop images here, or add them from files or from your Logs entries. Wheel to zoom, middle button (or Space and drag) to pan.</p>}
      </div>
      {menu && selected.length > 0 && <Menu at={menu} heading={menuHeading} groups={menuGroups} onClose={closeMenu} />}
      {filing && <FileImages board={board} items={filing} onClose={() => setFiling(null)} onFiled={onFiled} />}
      {fromLogs && <FromLogs onClose={() => setFromLogs(false)} onAdd={addFromLogs} />}
    </>
  )
}

