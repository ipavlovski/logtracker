import { expect, test } from 'vitest'
import { dayStatus } from './dayStatus.ts'

test("a day's dot says whether its notes are filed and its entries have projects", () => {
  const status = (entries: number, unassigned: number, notes: boolean) => dayStatus({ date: '2026-08-01', entries, unassigned, notes })
  expect(status(2, 0, false)).toEqual({ dot: 'green', text: '2 entries' })
  expect(status(2, 1, false)).toEqual({ dot: 'yellow', text: '2 entries, 1 without a project' })
  expect(status(1, 0, true)).toEqual({ dot: 'orange', text: '1 entry, notes left to file' })
  expect(status(3, 3, true)).toEqual({ dot: 'red', text: '3 entries, 3 without a project, notes left to file' })
  // Notes only: no entry is missing a project.
  expect(status(0, 0, true)).toEqual({ dot: 'orange', text: 'notes left to file' })
})
