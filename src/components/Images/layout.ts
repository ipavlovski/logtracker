import type { BoardItemDTO, BoardItemPatch } from '../../../shared/logs/types.ts'

// Geometry of a board: where its images are, and the arrangements made of a selection (pack, align, same height).
// Board units; y grows downwards. Rotation is left out of the boxes: an image's box is the one it has unturned.

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** The view: a board point p is on screen at p * k + (tx, ty). */
export interface View {
  tx: number
  ty: number
  k: number
}

export const MIN_K = 0.02
export const MAX_K = 16

/** Height over width; 3:4 until the image's size is known. */
export const shape = (i: Pick<BoardItemDTO, 'width' | 'height'>, measured?: number) => (i.width && i.height ? i.height / i.width : (measured ?? 0.75))

export const boxOf = (i: BoardItemDTO, measured?: number): Box => ({ x: i.x, y: i.y, w: i.w, h: i.w * shape(i, measured) })

export function bounds(boxes: Box[]): Box | null {
  if (!boxes.length) return null
  const x = Math.min(...boxes.map((b) => b.x))
  const y = Math.min(...boxes.map((b) => b.y))
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y }
}

export const intersects = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/** The view that shows `box` whole in a stage of the given size, with a margin. */
export function fit(box: Box, width: number, height: number, margin = 40): View {
  const k = Math.min(MAX_K, Math.max(MIN_K, Math.min((width - 2 * margin) / Math.max(box.w, 1), (height - 2 * margin) / Math.max(box.h, 1))))
  return { k, tx: width / 2 - (box.x + box.w / 2) * k, ty: height / 2 - (box.y + box.h / 2) * k }
}

/** Zooms by `factor` keeping the board point under the screen point (sx, sy) where it is. */
export function zoomAt(v: View, sx: number, sy: number, factor: number): View {
  const k = Math.min(MAX_K, Math.max(MIN_K, v.k * factor))
  const f = k / v.k
  return { k, tx: sx - (sx - v.tx) * f, ty: sy - (sy - v.ty) * f }
}

type Sized = { id: string } & Box

/**
 * Packs boxes into rows, tallest first, from the top-left corner of where they were: a block about as wide as it is
 * tall (a little wider), nothing overlapping, sizes kept.
 */
export function pack(items: Sized[], gap = 8): BoardItemPatch[] {
  const from = bounds(items)
  if (!from) return []
  const area = items.reduce((n, i) => n + (i.w + gap) * (i.h + gap), 0)
  const rowWidth = Math.max(Math.sqrt(area) * 1.25, Math.max(...items.map((i) => i.w)))
  const out: BoardItemPatch[] = []
  let x = 0
  let y = 0
  let rowHeight = 0
  for (const i of [...items].sort((a, b) => b.h - a.h || b.w - a.w)) {
    if (x > 0 && x + i.w > rowWidth) {
      x = 0
      y += rowHeight + gap
      rowHeight = 0
    }
    out.push({ id: i.id, x: from.x + x, y: from.y + y })
    x += i.w + gap
    rowHeight = Math.max(rowHeight, i.h)
  }
  return out
}

/** Lines the boxes up on one edge of their bounds. */
export function align(items: Sized[], edge: 'left' | 'top'): BoardItemPatch[] {
  const b = bounds(items)
  if (!b) return []
  return items.map((i) => (edge === 'left' ? { id: i.id, x: b.x } : { id: i.id, y: b.y }))
}

/** Gives every box the median height, keeping its shape and top-left corner. */
export function sameHeight(items: Sized[]): BoardItemPatch[] {
  if (!items.length) return []
  const heights = items.map((i) => i.h).sort((a, b) => a - b)
  const h = heights[Math.floor(heights.length / 2)]!
  return items.map((i) => ({ id: i.id, w: (i.w * h) / i.h }))
}

/** Scales boxes by `f` about the top-left corner of their bounds. */
export function scale(items: Sized[], f: number): BoardItemPatch[] {
  const b = bounds(items)
  if (!b) return []
  return items.map((i) => ({ id: i.id, x: b.x + (i.x - b.x) * f, y: b.y + (i.y - b.y) * f, w: i.w * f }))
}
