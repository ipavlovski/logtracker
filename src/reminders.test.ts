import { describe, expect, it } from 'vitest'
import type { OccurrenceDTO } from '../shared/types.ts'
import { dueReminders } from './reminders.ts'

const MIN = 60_000
const T = Date.UTC(2027, 0, 4, 12)
const occ = (id: string, startAt: number, remindMin: number | null): OccurrenceDTO => ({ eventId: id, title: id, startAt, endAt: startAt + 60 * MIN, allDay: false, location: '', recurring: false, remindMin, tags: [], area: null })

describe('reminders', () => {
  it('are due from their time until a quarter of an hour into the event, once', () => {
    const list = [occ('soon', T + 20 * MIN, 30), occ('later', T + 90 * MIN, 30), occ('none', T + 5 * MIN, null), occ('now', T, 0), occ('missed', T - 20 * MIN, 10), occ('slept', T - 10 * MIN, 10)]
    expect(dueReminders(list, T, new Set()).map((d) => d.occurrence.eventId)).toEqual(['soon', 'now', 'slept'])
    expect(dueReminders(list, T, new Set([`soon|${T + 20 * MIN}`])).map((d) => d.occurrence.eventId)).toEqual(['now', 'slept'])
  })
})
