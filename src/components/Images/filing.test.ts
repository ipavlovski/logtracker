import { expect, test } from 'vitest'
import { addedDays, suggestedDay } from './filing.ts'

const added = (...days: [number, number, number][]) => days.map(([m, d, h]) => ({ addedAt: new Date(2026, m - 1, d, h).getTime() }))

test('counts the local days images were added on', () => {
  expect(addedDays(added([12, 23, 0], [12, 22, 23], [12, 23, 9]))).toEqual([
    { date: '2026-12-22', count: 1 },
    { date: '2026-12-23', count: 2 },
  ])
})

test('suggests the day most were added on, the latest of equals', () => {
  expect(suggestedDay(added([12, 20, 9], [12, 20, 10], [12, 23, 9]))).toBe('2026-12-20')
  expect(suggestedDay(added([12, 20, 9], [12, 23, 9]))).toBe('2026-12-23')
  expect(suggestedDay([])).toBeUndefined()
})
