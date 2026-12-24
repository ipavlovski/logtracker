import { expect, test } from 'vitest'
import { monthGrid, shiftDateByMonths, shiftMonth } from './month.ts'

test('a month grid starts on the week start and spans six weeks', () => {
  const monday = monthGrid({ year: 2026, month: 11 }, 1)
  expect(monday).toHaveLength(42)
  expect([monday[0], monday[1], monday[41]]).toEqual(['2026-11-30', '2026-12-01', '2027-01-10'])
  expect(monthGrid({ year: 2026, month: 11 }, 0)[0]).toBe('2026-11-29')
})

test('months step across years', () => {
  expect(shiftMonth({ year: 2026, month: 11 }, 1)).toEqual({ year: 2027, month: 0 })
  expect(shiftMonth({ year: 2026, month: 0 }, -13)).toEqual({ year: 2024, month: 11 })
})

test('a day keeps its number in another month, or takes its last day', () => {
  expect(shiftDateByMonths('2026-12-24', -1)).toBe('2026-11-24')
  expect(shiftDateByMonths('2027-01-31', 1)).toBe('2027-02-28')
  expect(shiftDateByMonths('2028-02-29', 12)).toBe('2029-02-28')
})
