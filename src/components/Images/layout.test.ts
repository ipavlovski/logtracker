import { describe, expect, it } from 'vitest'
import { align, bounds, fit, intersects, pack, sameHeight, scale, zoomAt } from './layout.ts'

const box = (id: string, x: number, y: number, w: number, h: number) => ({ id, x, y, w, h })

describe('board layout', () => {
  it('packs a selection into rows without overlaps, from where it was', () => {
    const items = [box('a', 500, 300, 100, 100), box('b', 90, 40, 200, 50), box('c', 10, 900, 60, 120), box('d', 0, 0, 100, 100)]
    const packed = pack(items)
    const placed = items.map((i) => ({ ...i, ...packed.find((p) => p.id === i.id) })) as typeof items
    expect(bounds(placed)).toMatchObject({ x: 0, y: 0 })
    for (const a of placed) for (const b of placed) if (a !== b) expect(intersects(a, b)).toBe(false)
    // Tallest first.
    expect(placed.find((p) => p.id === 'c')).toMatchObject({ x: 0, y: 0 })
  })

  it('aligns, gives the same height and scales about the top-left corner', () => {
    const items = [box('a', 10, 20, 100, 50), box('b', 40, 5, 60, 60), box('c', 0, 0, 30, 90)]
    expect(align(items, 'left').map((p) => p.x)).toEqual([0, 0, 0])
    expect(sameHeight(items)).toEqual([
      { id: 'a', w: 120 },
      { id: 'b', w: 60 },
      { id: 'c', w: 20 },
    ])
    expect(scale(items, 2)[0]).toEqual({ id: 'a', x: 20, y: 40, w: 200 })
  })

  it('fits a box in the stage and zooms about a point', () => {
    const v = fit({ x: 100, y: 100, w: 200, h: 100 }, 1000, 600, 0)
    expect(v.k).toBe(5)
    expect([200 * v.k + v.tx, 150 * v.k + v.ty]).toEqual([500, 300])
    const z = zoomAt(v, 500, 300, 2)
    expect([200 * z.k + z.tx, 150 * z.k + z.ty]).toEqual([500, 300])
  })
})
