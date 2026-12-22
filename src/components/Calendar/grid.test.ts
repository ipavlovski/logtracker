import { describe, expect, it } from 'vitest'
import { placeDay, shiftTime, snap } from './grid.ts'

const H = 3_600_000
const DAY0 = new Date(2027, 0, 4).getTime()
const ev = (id: string, from: number, to: number) => ({ id, startAt: DAY0 + from * H, endAt: DAY0 + to * H })

describe('the time grid', () => {
  it('puts overlapping events side by side, and gives the width back after them', () => {
    const placed = placeDay([ev('a', 9, 11), ev('b', 10, 12), ev('c', 10.5, 11.5), ev('d', 11, 12), ev('e', 14, 15)], DAY0, DAY0 + 24 * H)
    expect(placed.map((p) => [p.item.id, p.lane, p.lanes])).toEqual([['a', 0, 3], ['b', 1, 3], ['c', 2, 3], ['d', 0, 3], ['e', 0, 1]])
    expect(placed[0]).toMatchObject({ top: 9 / 24, height: 2 / 24 })
  })

  it('cuts an event to the day, and draws a short one long enough to read', () => {
    const [night, short] = placeDay([ev('night', -2, 3), ev('short', 5, 5.1), ev('other day', 30, 31)], DAY0, DAY0 + 24 * H)
    expect(night).toMatchObject({ top: 0, height: 3 / 24 })
    expect(short!.height).toBeCloseTo(25 / 60 / 24)
  })

  it('moves by days and minutes on the wall clock, in steps', () => {
    expect(new Date(shiftTime(new Date(2027, 2, 13, 9, 30).getTime(), 2, 45))).toEqual(new Date(2027, 2, 15, 10, 15))
    expect([snap(7), snap(8), snap(-22), snap(50, 30)]).toEqual([0, 15, -15, 60])
  })
})
