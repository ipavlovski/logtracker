import { describe, expect, it } from 'vitest'
import { heatLevel, heatmapWeeks } from './heatmap.ts'

describe('heatmap', () => {
  it('lays out whole weeks from Sunday, ending on the given day', () => {
    // 2026-09-30 is a Wednesday.
    const cols = heatmapWeeks('2026-09-30', 3)
    expect(cols.map((c) => [c[0], c.at(-1), c.length])).toEqual([
      ['2026-09-13', '2026-09-19', 7],
      ['2026-09-20', '2026-09-26', 7],
      ['2026-09-27', '2026-09-30', 4],
    ])
  })

  it('buckets counts into four levels relative to the busiest day', () => {
    expect([0, 1, 5, 6, 10, 20].map((n) => heatLevel(n, 20))).toEqual([0, 1, 1, 2, 2, 4])
    expect(heatLevel(3, 0)).toBe(0)
  })
})

describe('heatmapWeeks with weeks starting on Monday', () => {
  it('puts Monday on top and still ends on the end date', () => {
    // 2026-12-22 is a Tuesday.
    const cols = heatmapWeeks('2026-12-22', 2, 1)
    expect(cols[0]).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20'])
    expect(cols[1]).toEqual(['2026-12-21', '2026-12-22'])
  })
})
