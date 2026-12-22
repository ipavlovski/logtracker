import Database from 'better-sqlite3'
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { toIsoDate } from '../shared/dates.ts'
import type { ContactDTO, CsvPreview, EventDTO, MessageDTO, OccurrenceDTO, PersonDTO, ProgressItem, ScheduledPaymentDTO, TaskDTO, TaskMediaDTO, TransactionDTO, WebVisitDTO, YtWatchDTO } from '../shared/types.ts'

// The db client reads LOGTRACKER_DATA_DIR at import time, so the app is imported after setting it.
const root = mkdtempSync(path.join(os.tmpdir(), 'logtracker-'))
process.env.LOGTRACKER_DATA_DIR = path.join(root, 'data')
process.env.NODE_ENV = 'test'
let app: typeof import('./app.ts').app

beforeAll(async () => {
  app = (await import('./app.ts')).app
})
// The database closed first: Windows can't delete open database files.
afterAll(async () => {
  await (await import('./db/testing.ts')).removeDataDir(root)
})

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await app.request(url, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  const json = await res.json()
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${JSON.stringify(json)}`)
  return json as T
}

async function upload<T>(url: string, name: string, content: string, fields: Record<string, string> = {}): Promise<T> {
  const form = new FormData()
  form.append('file', new File([content], name))
  for (const [k, v] of Object.entries(fields)) form.append(k, v)
  const res = await app.request(url, { method: 'POST', body: form })
  const json = await res.json()
  if (!res.ok) throw new Error(`POST ${url} → ${res.status} ${JSON.stringify(json)}`)
  return json as T
}

const local = (date: string, h = 0, m = 0) => new Date(`${date}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`).getTime()

describe('tasks and progress', () => {
  it('keeps tasks in order, ticks them, and reports progress by the day they were done', async () => {
    const coop = ['project/coop']
    await req<TaskDTO>('POST', '/api/tasks', { tags: coop, text: 'frame' })
    await req<TaskDTO>('POST', '/api/tasks', { tags: ['project/garden'], text: 'weed' })
    await req<TaskDTO>('POST', '/api/tasks', { tags: ['Project/Coop/Roof'], text: 'roof' })
    const b = await req<TaskDTO>('POST', '/api/tasks', { tags: coop, text: 'walls' })
    expect(b.tags).toEqual(coop)
    // In the order they were added, whatever their tags; a tag lists what is under it too.
    expect((await req<{ tasks: TaskDTO[] }>('GET', '/api/tasks')).tasks.map((t) => t.text)).toEqual(['frame', 'weed', 'roof', 'walls'])
    expect((await req<{ tasks: TaskDTO[] }>('GET', '/api/tasks?tag=project/coop')).tasks.map((t) => t.text)).toEqual(['frame', 'roof', 'walls'])

    const done = await req<TaskDTO>('PATCH', `/api/tasks/${b.id}`, { done: true })
    expect(done.done).toBe(true)
    // Ticking again keeps the first time it was done.
    expect((await req<TaskDTO>('PATCH', `/api/tasks/${b.id}`, { done: true })).doneAt).toBe(done.doneAt)
    await req('POST', '/api/progress/notes', { tags: coop, date: '2026-10-01', text: 'poured footings' })
    const items = (await req<{ items: ProgressItem[] }>('GET', '/api/progress')).items
    expect(items.map((i) => [i.kind, i.text, i.tag])).toEqual([
      ['task', 'walls', 'project/coop'],
      ['note', 'poured footings', 'project/coop'],
    ])
    expect((await req<{ items: ProgressItem[] }>('GET', '/api/progress?from=2026-10-02&to=2026-10-02')).items).toEqual([])
  })

  it('attaches pasted pictures and videos to a task, serves them with ranges, and sweeps their files once they are deleted', async () => {
    const t = await req<TaskDTO>('POST', '/api/tasks', { tags: ['project/shed'], text: 'see screenshot' })
    expect(t.media).toEqual([])
    // A screenshot comes with its type; a file without one is typed by its extension.
    const png = await upload<TaskMediaDTO>(`/api/tasks/${t.id}/media`, 'image.png', 'PNGDATA')
    const clip = await upload<TaskMediaDTO>(`/api/tasks/${t.id}/media`, 'clip.mp4', '0123456789')
    expect([png.mime, clip.mime]).toEqual(['image/png', 'video/mp4'])
    await expect(upload(`/api/tasks/${t.id}/media`, 'notes.txt', 'hello')).rejects.toThrow(/not a picture or a video/)
    expect((await req<{ tasks: TaskDTO[] }>('GET', '/api/tasks?tag=project/shed')).tasks[0]!.media.map((m) => m.name)).toEqual(['image.png', 'clip.mp4'])

    const whole = await app.request(`/api/tasks/media/${png.id}`)
    expect([whole.status, whole.headers.get('content-type'), await whole.text()]).toEqual([200, 'image/png', 'PNGDATA'])
    const part = await app.request(`/api/tasks/media/${clip.id}`, { headers: { range: 'bytes=2-5' } })
    expect([part.status, part.headers.get('content-range'), await part.text()]).toEqual([206, 'bytes 2-5/10', '2345'])

    const dir = path.join(process.env.LOGTRACKER_DATA_DIR!, 'media', 'tasks')
    // Deleting takes the row; the file stays (an undo may want it) until the sweep at the next start.
    await req('DELETE', `/api/tasks/media/${png.id}`)
    expect(readdirSync(dir).sort()).toEqual([`${clip.id}.mp4`, `${png.id}.png`].sort())
    expect((await import('./lib/taskMedia.ts')).sweepMedia()).toBe(1)
    expect(readdirSync(dir)).toEqual([`${clip.id}.mp4`])
    // Deleting the project deletes its tasks and their files.
    await req('DELETE', `/api/tasks/${t.id}`)
    expect((await import('./lib/taskMedia.ts')).sweepMedia()).toBe(1)
    expect(readdirSync(dir)).toEqual([])
    expect((await app.request(`/api/tasks/media/${clip.id}`)).status).toBe(404)
  })
})

describe('calendar', () => {
  it('expands recurring events into the range read, up to their last day', async () => {
    await req<EventDTO>('POST', '/api/events', { title: 'Standup', startAt: local('2026-10-05', 9), endAt: local('2026-10-05', 9, 15), recurrence: 'weekly', until: '2026-10-19' })
    await req<EventDTO>('POST', '/api/events', { title: 'Rent', startAt: local('2026-01-31'), endAt: local('2026-02-01'), allDay: true, recurrence: 'monthly' })
    await req<EventDTO>('POST', '/api/events', { title: 'Dentist', startAt: local('2026-10-14', 14), endAt: local('2026-10-14', 15) })
    const occ = (await req<{ occurrences: OccurrenceDTO[] }>('GET', `/api/events/occurrences?from=${local('2026-10-01')}&to=${local('2026-11-01')}`)).occurrences
    expect(occ.map((o) => [o.title, new Date(o.startAt).getDate()])).toEqual([
      ['Standup', 5],
      ['Standup', 12],
      ['Dentist', 14],
      ['Standup', 19],
      ['Rent', 31],
    ])
    // February has no 31st: no rent that month.
    expect((await req<{ occurrences: OccurrenceDTO[] }>('GET', `/api/events/occurrences?from=${local('2026-02-01')}&to=${local('2026-03-01')}`)).occurrences).toEqual([])
    await expect(req('POST', '/api/events', { title: 'x', startAt: 10, endAt: 5 })).rejects.toThrow(/ends after/)
  })
})

describe('calendar repeats, reminders and files', () => {
  it('repeats every nth week and every year, Feb 29th only in leap years', async () => {
    const occ = async (from: string, to: string, title: string) =>
      (await req<{ occurrences: OccurrenceDTO[] }>('GET', `/api/events/occurrences?from=${local(from)}&to=${local(to)}`)).occurrences.filter((o) => o.title === title).map((o) => toIsoDate(new Date(o.startAt)))
    await req('POST', '/api/events', { title: 'Bins', startAt: local('2027-01-04', 7), endAt: local('2027-01-04', 8), recurrence: 'weekly', every: 2, remindMin: 30 })
    expect(await occ('2027-01-01', '2027-02-08', 'Bins')).toEqual(['2027-01-04', '2027-01-18', '2027-02-01'])
    // Far on, the count still starts from the first one.
    expect(await occ('2029-01-01', '2029-01-22', 'Bins')).toEqual(['2029-01-01', '2029-01-15'])
    await req('POST', '/api/events', { title: 'Leap day', startAt: local('2028-02-29'), endAt: local('2028-03-01'), allDay: true, recurrence: 'yearly' })
    expect([await occ('2028-01-01', '2028-12-31', 'Leap day'), await occ('2029-01-01', '2029-12-31', 'Leap day'), await occ('2032-01-01', '2032-12-31', 'Leap day')]).toEqual([['2028-02-29'], [], ['2032-02-29']])
    expect((await req<{ occurrences: OccurrenceDTO[] }>('GET', `/api/events/occurrences?from=${local('2027-01-04')}&to=${local('2027-01-05')}`)).occurrences.find((o) => o.title === 'Bins')).toMatchObject({ remindMin: 30, recurring: true })
    await expect(req('POST', '/api/events', { title: 'x', startAt: 1, endAt: 2, every: 0 })).rejects.toThrow('400')
  })

  it('changes or drops one occurrence of a repeat, leaving the rest', async () => {
    const series = await req<EventDTO>('POST', '/api/events', { title: 'Standup', startAt: local('2035-03-05', 9), endAt: local('2035-03-05', 9, 30), recurrence: 'daily', tags: ['work'] })
    const week = async () => (await req<{ occurrences: OccurrenceDTO[] }>('GET', `/api/events/occurrences?from=${local('2035-03-05')}&to=${local('2035-03-10')}`)).occurrences.filter((o) => o.title.startsWith('Standup')).map((o) => [o.title, toIsoDate(new Date(o.startAt)), new Date(o.startAt).getHours()])
    // Wednesday's is moved to the afternoon and renamed; Thursday's does not take place.
    const { event } = await req<{ event: EventDTO }>('POST', `/api/events/${series.id}/except`, { startAt: local('2035-03-07', 9), replace: { title: 'Standup (late)', startAt: local('2035-03-07', 15), endAt: local('2035-03-07', 15, 30), tags: ['work'] } })
    expect(event).toMatchObject({ recurrence: 'none', tags: ['work'] })
    expect(await req('POST', `/api/events/${series.id}/except`, { startAt: local('2035-03-08', 9) })).toEqual({ event: null })
    expect(await week()).toEqual([
      ['Standup', '2035-03-05', 9],
      ['Standup', '2035-03-06', 9],
      ['Standup (late)', '2035-03-07', 15],
      ['Standup', '2035-03-09', 9],
    ])
    await expect(req('POST', `/api/events/${series.id}/except`, { startAt: local('2035-03-06', 10) })).rejects.toThrow('400')
    await expect(req('POST', `/api/events/${event.id}/except`, { startAt: event.startAt })).rejects.toThrow('400')
    // The series moved to 10:00: the days left out stay left out.
    await req('PATCH', `/api/events/${series.id}`, { startAt: local('2035-03-05', 10), endAt: local('2035-03-05', 10, 30) })
    expect((await week()).filter((o) => o[0] === 'Standup')).toEqual([
      ['Standup', '2035-03-05', 10],
      ['Standup', '2035-03-06', 10],
      ['Standup', '2035-03-09', 10],
    ])
    expect(await (await app.request('/api/events/export')).text()).toMatch(/EXDATE:2035030[78]T/)
    await req('DELETE', `/api/events/${series.id}`)
    await req('DELETE', `/api/events/${event.id}`)
  })

  it('writes a calendar file other calendars read, and reads one back without doubling', async () => {
    const res = await app.request('/api/events/export')
    expect(res.headers.get('content-type')).toContain('text/calendar')
    const ics = await res.text()
    expect(ics).toContain('SUMMARY:Bins')
    expect(ics).toMatch(/RRULE:FREQ=WEEKLY;INTERVAL=2\r\n/)
    expect(ics).toContain('TRIGGER:-PT30M')
    expect(ics).toMatch(/DTSTART;VALUE=DATE:20280229\r\nDTEND;VALUE=DATE:20280301/)
    expect(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75)).toBe(true)

    const file = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'UID:abc-1@example.com',
      'DTSTART;TZID=America/Toronto:20270310T140000',
      'DTEND;TZID=America/Toronto:20270310T153000',
      'SUMMARY:Dentist\\, cleaning',
      'LOCATION:12 Main St',
      'DESCRIPTION:Bring the form\\nand the card with a long line that is folded here and goes on a',
      ' nd on',
      'RRULE:FREQ=MONTHLY;INTERVAL=6;COUNT=3',
      'BEGIN:VALARM',
      'TRIGGER:-P1D',
      'ACTION:DISPLAY',
      'END:VALARM',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:abc-2@example.com',
      'DTSTART;VALUE=DATE:20270704',
      'SUMMARY:Holiday',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'SUMMARY:No start',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')
    expect(await upload('/api/events/import', 'cal.ics', file)).toEqual({ added: 2, updated: 0, skipped: 1 })
    expect(await upload('/api/events/import', 'cal.ics', file.replace('12 Main St', '14 Main St'))).toEqual({ added: 0, updated: 2, skipped: 1 })
    const events = (await req<{ events: EventDTO[] }>('GET', '/api/events')).events
    expect(events.find((e) => e.title === 'Dentist, cleaning')).toMatchObject({
      startAt: local('2027-03-10', 14),
      endAt: local('2027-03-10', 15, 30),
      location: '14 Main St',
      notes: 'Bring the form\nand the card with a long line that is folded here and goes on and on',
      recurrence: 'monthly',
      every: 6,
      until: '2028-03-10',
      remindMin: 1440,
    })
    expect(events.find((e) => e.title === 'Holiday')).toMatchObject({ allDay: true, startAt: local('2027-07-04'), endAt: local('2027-07-05') })
    await expect(upload('/api/events/import', 'x.ics', 'hello')).rejects.toThrow(/Not a calendar file/)
  })
})

describe('finance', () => {
  const statement = 'Date,Description,Amount\n2026-10-02,GROCER,-45.10\n2026-10-03,PAYROLL,1500.00\n2026-10-03,GROCER,-45.10\n'

  it('imports a statement once, categorizing payees as they were categorized by hand', async () => {
    await req('POST', '/api/finance/transactions', { date: '2026-09-20', amount: -1000, payee: 'GROCER', category: 'groceries' })
    const preview = await upload<CsvPreview>('/api/finance/import/preview', 'oct.csv', statement)
    expect(preview.rows.map((r) => [r.date, r.amount, r.duplicate])).toEqual([
      ['2026-10-02', -4510, false],
      ['2026-10-03', 150000, false],
      ['2026-10-03', -4510, false],
    ])
    expect(await upload('/api/finance/import', 'oct.csv', statement)).toEqual({ added: 3, duplicates: 0, skipped: 0 })
    // An overlapping statement adds only its new line.
    expect(await upload('/api/finance/import', 'oct2.csv', statement + '2026-10-04,CAFE,-3.00\n')).toEqual({ added: 1, duplicates: 3, skipped: 0 })

    const txs = (await req<{ transactions: TransactionDTO[] }>('GET', '/api/finance/transactions?from=2026-10-01&to=2026-10-31')).transactions
    expect(txs.filter((t) => t.payee === 'GROCER').map((t) => t.category)).toEqual(['groceries', 'groceries'])
    const sum = await req<{ spent: number; income: number }>('GET', '/api/finance/summary?month=2026-10')
    expect([sum.spent, sum.income]).toEqual([9320, 150000])
  })

  it('logs a scheduled payment as paid and moves it on, staying on its day', async () => {
    const s = await req<ScheduledPaymentDTO>('POST', '/api/finance/scheduled', { payee: 'Landlord', amount: -120000, cadence: 'monthly', nextDue: '2026-01-31', category: 'rent' })
    const r = await req<{ transaction: TransactionDTO; scheduled: ScheduledPaymentDTO }>('POST', `/api/finance/scheduled/${s.id}/paid`, { date: '2026-01-30' })
    expect(r.transaction).toMatchObject({ date: '2026-01-30', amount: -120000, source: 'scheduled', category: 'rent' })
    expect(r.scheduled.nextDue).toBe('2026-02-28')
    // A short month does not move it for good: back on the 31st in March.
    const again = await req<{ scheduled: ScheduledPaymentDTO }>('POST', `/api/finance/scheduled/${s.id}/paid`, { date: '2026-02-27' })
    expect(again.scheduled).toMatchObject({ nextDue: '2026-03-31', anchorDay: 31 })
    // A due date set by hand is the day it falls on from then.
    expect(await req<ScheduledPaymentDTO>('PATCH', `/api/finance/scheduled/${s.id}`, { nextDue: '2026-04-15', amount: -125000 })).toMatchObject({ nextDue: '2026-04-15', anchorDay: 15, amount: -125000 })
  })

  it('reads a statement the way it is told to, and the account’s next one the same way', async () => {
    const acc = await req<{ id: string }>('POST', '/api/finance/accounts', { name: 'Card' })
    // A card statement: day first, spending positive, the balance in a column that looks like the amount.
    const csv = 'Posted,Balance,Charge,Merchant\n03/04/2027,900.00,12.50,GROCER #4411 TORONTO\n05/04/2027,880.00,20.00,BOOKSHOP\n'
    const guess = await upload<CsvPreview>('/api/finance/import/preview', 'card.csv', csv, { accountId: acc.id })
    expect(guess.headers).toEqual(['Posted', 'Balance', 'Charge', 'Merchant'])
    expect(guess.remembered).toBe(false)
    const mapping = { ...guess.mapping, amount: 2, description: 3, order: 'dmy', flip: true }
    const told = await upload<CsvPreview>('/api/finance/import/preview', 'card.csv', csv, { accountId: acc.id, mapping: JSON.stringify(mapping) })
    // The shop was categorized on other lines ("GROCER", by hand and on a statement): this branch of it follows.
    expect(told.rows).toEqual([
      { date: '2027-04-03', payee: 'GROCER #4411 TORONTO', amount: -1250, category: 'groceries', duplicate: false },
      { date: '2027-04-05', payee: 'BOOKSHOP', amount: -2000, category: '', duplicate: false },
    ])
    expect(await upload('/api/finance/import', 'card.csv', csv, { accountId: acc.id, mapping: JSON.stringify(mapping) })).toEqual({ added: 2, duplicates: 0, skipped: 0 })
    // Next month's file has the same columns: read the same way without being told.
    const next = await upload<CsvPreview>('/api/finance/import/preview', 'card2.csv', 'Posted,Balance,Charge,Merchant\n07/05/2027,850.00,30.00,BOOKSHOP\n', { accountId: acc.id })
    expect(next.remembered).toBe(true)
    expect(next.rows).toMatchObject([{ date: '2027-05-07', amount: -3000 }])
    // The same file under no account is still the same statement.
    const none = await upload<CsvPreview>('/api/finance/import/preview', 'card.csv', csv, { mapping: JSON.stringify(mapping) })
    expect(none.rows.map((r) => r.duplicate)).toEqual([true, true])
    await expect(upload('/api/finance/import/preview', 'card.csv', csv, { mapping: '{"date":0,"description":1}' })).rejects.toThrow('400')
  })
  it('keeps a category as a spend/… tag, apart from the other tags, and moves the ones written as text', async () => {
    const tx = await req<TransactionDTO>('POST', '/api/finance/transactions', { date: '2032-01-05', amount: -900, payee: 'Diner', category: 'Eating Out', tags: ['trip/halifax'] })
    expect(tx).toMatchObject({ category: 'eating-out', tags: ['trip/halifax'] })
    const { tagsFor } = await import('./lib/taxonomy.ts')
    expect(tagsFor('transaction', [tx.id]).get(tx.id)).toEqual(['trip/halifax', 'spend/eating-out'])
    // Changing the tags keeps the category; changing the category keeps the tags; a spend/… tag is the category.
    expect(await req('PATCH', `/api/finance/transactions/${tx.id}`, { tags: ['work'] })).toMatchObject({ category: 'eating-out', tags: ['work'] })
    expect(await req('PATCH', `/api/finance/transactions/${tx.id}`, { category: 'food/restaurants' })).toMatchObject({ category: 'food/restaurants', tags: ['work'] })
    expect(await req('PATCH', `/api/finance/transactions/${tx.id}`, { tags: ['work', 'spend/fun'] })).toMatchObject({ category: 'fun', tags: ['work'] })
    expect(await req('PATCH', `/api/finance/transactions/${tx.id}`, { category: '' })).toMatchObject({ category: '', tags: ['work'] })

    // From before: the category as text in its column.
    const { db } = await import('./db/client.ts')
    db.$client.prepare("UPDATE transactions SET category = 'Car Repairs' WHERE id = ?").run(tx.id)
    const { moveCategoriesToTags } = await import('./lib/finance/finance.ts')
    expect(moveCategoriesToTags()).toBe(1)
    expect(moveCategoriesToTags()).toBe(0)
    const list = (await req<{ transactions: TransactionDTO[] }>('GET', '/api/finance/transactions?from=2032-01-01&to=2032-01-31')).transactions
    expect(list).toMatchObject([{ id: tx.id, category: 'car-repairs', tags: ['work'] }])
    await req('DELETE', `/api/finance/transactions/${tx.id}`)
  })

  it('lists a statement as an import and takes it out again', async () => {
    const before = (await req<{ imports: { id: string }[] }>('GET', '/api/imports')).imports.length
    const csv = 'Date,Description,Amount\n2034-03-02,BATCH SHOP,-10.00\n2034-03-03,BATCH CAFE,-4.00\n'
    expect(await upload('/api/finance/import', 'march.csv', csv)).toMatchObject({ added: 2 })
    // Nothing new: no batch.
    expect(await upload('/api/finance/import', 'march-again.csv', csv)).toMatchObject({ added: 0 })
    const imports = (await req<{ imports: { id: string; kind: string; name: string; added: number; left: number }[] }>('GET', '/api/imports')).imports
    expect(imports).toHaveLength(before + 1)
    expect(imports[0]).toMatchObject({ kind: 'finance', name: 'march.csv', added: 2, left: 2 })
    const month = async () => (await req<{ transactions: TransactionDTO[] }>('GET', '/api/finance/transactions?from=2034-03-01&to=2034-03-31')).transactions
    await req('DELETE', `/api/finance/transactions/${(await month())[0]!.id}`)
    expect((await req<{ imports: { left: number }[] }>('GET', '/api/imports')).imports[0]!.left).toBe(1)
    expect(await req('DELETE', `/api/imports/${imports[0]!.id}`)).toEqual({ removed: 1 })
    expect(await month()).toEqual([])
    expect((await req<{ imports: unknown[] }>('GET', '/api/imports')).imports).toHaveLength(before)
    await expect(req('DELETE', `/api/imports/${imports[0]!.id}`)).rejects.toThrow('404')
  })

  it('totals an account kept in another currency apart', async () => {
    const usd = await req<{ id: string; currency: string }>('POST', '/api/finance/accounts', { name: 'US card', currency: 'usd' })
    expect(usd.currency).toBe('USD')
    await expect(req('POST', '/api/finance/accounts', { name: 'x', currency: 'dollars' })).rejects.toThrow('400')
    await req('POST', '/api/finance/transactions', { date: '2033-02-03', amount: -700, payee: 'Diner', accountId: usd.id })
    await req('POST', '/api/finance/transactions', { date: '2033-02-04', amount: -300, payee: 'Bus' })
    expect(await req('GET', '/api/finance/summary?month=2033-02&currency=CAD')).toMatchObject({ spent: 300, others: [{ currency: 'USD', spent: 700, income: 0 }] })
    expect(await req('GET', '/api/finance/summary?month=2033-02')).toMatchObject({ spent: 1000, others: [] })
    expect((await req<{ months: { spent: number }[] }>('GET', '/api/finance/months?to=2033-02&currency=CAD')).months.at(-1)!.spent).toBe(300)
    expect((await req<{ months: { spent: number }[] }>('GET', '/api/finance/months?to=2033-02&currency=USD')).months.at(-1)!.spent).toBe(1000)
    expect(await req('PATCH', `/api/finance/accounts/${usd.id}`, { currency: 'CAD' })).toMatchObject({ currency: 'CAD' })
    expect(await req('GET', '/api/finance/summary?month=2033-02&currency=CAD')).toMatchObject({ spent: 1000, others: [] })
  })

  it('leaves transfers between accounts out of the totals, and keeps budgets', async () => {
    const out = await req<TransactionDTO>('POST', '/api/finance/transactions', { date: '2031-05-10', amount: -50000, payee: 'To savings', transfer: true })
    await req('POST', '/api/finance/transactions', { date: '2031-05-11', amount: -1200, payee: 'Cafe', category: 'food' })
    await req('POST', '/api/finance/transactions', { date: '2031-03-02', amount: 9000, payee: 'Refund' })
    expect(out.transfer).toBe(true)
    const { months } = await req<{ months: { month: string; income: number; spent: number }[] }>('GET', '/api/finance/months?to=2031-05')
    expect(months).toHaveLength(12)
    expect(months[0]!.month).toBe('2030-06')
    expect(months.slice(-3)).toEqual([
      { month: '2031-03', income: 9000, spent: 0 },
      { month: '2031-04', income: 0, spent: 0 },
      { month: '2031-05', income: 0, spent: 1200 },
    ])
    await req('PATCH', `/api/finance/transactions/${out.id}`, { transfer: false })
    expect((await req<{ months: { spent: number }[] }>('GET', '/api/finance/months?to=2031-05')).months.at(-1)!.spent).toBe(51200)

    expect(await req('PUT', '/api/finance/budgets', { budgets: { food: 40000, ' rent ': 150000, none: 0 } })).toEqual({ budgets: { food: 40000, rent: 150000 } })
    expect(await req('GET', '/api/finance/budgets')).toEqual({ budgets: { food: 40000, rent: 150000 } })
    await expect(req('PUT', '/api/finance/budgets', { budgets: { food: 1.5 } })).rejects.toThrow('400')
  })
})

describe('communications', () => {
  it('imports backups once and lists what was sent', async () => {
    const xml = '<smses><sms address="1" date="1760000000000" type="2" body="hi" /><sms address="1" date="1760000100000" type="1" body="yo" /></smses>'
    expect(await upload('/api/comms/import', 'sms.xml', xml)).toMatchObject({ added: 2, duplicates: 0 })
    expect(await upload('/api/comms/import', 'sms.xml', xml)).toMatchObject({ added: 0, duplicates: 2 })
    await expect(upload('/api/comms/import', 'WhatsApp Chat with Sam.txt', '10/22/26, 9:41 PM - Ilya: hi')).rejects.toThrow(/WhatsApp name/)
    await req('PUT', '/api/comms/identity', { names: ['Ilya'], emails: [] })
    expect(await upload('/api/comms/import', 'WhatsApp Chat with Sam.txt', '10/22/26, 9:41 PM - Ilya: hi')).toMatchObject({ added: 1 })

    const out = (await req<{ messages: MessageDTO[] }>('GET', `/api/comms/messages?from=1750000000000&to=${Date.now() + 86_400_000}&direction=out`)).messages
    expect(out.map((m) => [m.channel, m.snippet])).toEqual([
      ['whatsapp', 'hi'],
      ['sms', 'hi'],
    ])
  })

  it('merges a name, a number and an address into one contact, and takes one out again', async () => {
    const log = (counterpart: string, at: number, direction = 'out') => req<MessageDTO>('POST', '/api/comms/messages', { channel: 'sms', direction, counterpart, snippet: `to ${counterpart}`, at })
    const at = Date.UTC(2034, 4, 2, 12)
    const range = `from=${at - 86_400_000}&to=${at + 86_400_000}`
    for (const [i, who] of ['Robin (+1 555 0100)', 'robin@example.com', 'R. Vale', 'Someone else'].entries()) await log(who, at + i * 1000, i === 1 ? 'in' : 'out')
    const people = async () => (await req<{ people: PersonDTO[] }>('GET', `/api/comms/people?${range}`)).people.map((p) => [p.name, p.identities, p.out, p.in, !!p.contactId])
    expect(await people()).toHaveLength(4)

    const first = await req<ContactDTO>('POST', '/api/comms/contacts', { identities: ['Robin (+1 555 0100)', 'robin@example.com'], name: 'Robin Vale' })
    expect(first).toMatchObject({ name: 'Robin Vale', identities: ['Robin (+1 555 0100)', 'robin@example.com'] })
    // Merging one more with either of them joins the same contact, and keeps its name.
    const contact = await req<ContactDTO>('POST', '/api/comms/contacts', { identities: ['R. Vale', 'robin@example.com'] })
    expect(contact).toMatchObject({ id: first.id, name: 'Robin Vale' })
    expect(contact.identities).toHaveLength(3)
    expect((await people()).sort()).toEqual([
      ['Robin Vale', 3, 2, 1, true],
      ['Someone else', 1, 1, 0, false],
    ])

    // A conversation opened from any of them shows them all; a search finds them by the contact's name.
    const convo = await req<{ messages: MessageDTO[]; contact: ContactDTO | null }>('GET', `/api/comms/messages?${range}&with=${encodeURIComponent('R. Vale')}`)
    expect(convo.contact?.id).toBe(contact.id)
    expect(convo.messages.map((m) => [m.counterpart, m.contact])).toEqual([
      ['R. Vale', 'Robin Vale'],
      ['robin@example.com', 'Robin Vale'],
      ['Robin (+1 555 0100)', 'Robin Vale'],
    ])
    expect((await req<{ messages: MessageDTO[] }>('GET', `/api/comms/messages?${range}&q=robin%20vale`)).messages).toHaveLength(3)

    expect(await req('PATCH', `/api/comms/contacts/${contact.id}`, { name: 'Robin' })).toMatchObject({ name: 'Robin' })
    await expect(req('PATCH', `/api/comms/contacts/${contact.id}`, { name: ' ' })).rejects.toThrow('400')
    expect((await req<{ contact: ContactDTO }>('POST', `/api/comms/contacts/${contact.id}/separate`, { identity: 'R. Vale' })).contact.identities).toHaveLength(2)
    expect(await people()).toHaveLength(3)
    await req('DELETE', `/api/comms/contacts/${contact.id}`)
    expect(await people()).toHaveLength(4)
    expect((await req<{ contacts: ContactDTO[] }>('GET', '/api/comms/contacts')).contacts).toEqual([])
  })

  it('knows a message again after its contact is renamed, keeps repeats apart, and pages', async () => {
    const backup = (name: string) => `<smses><sms address="+1 555-0100" contact_name="${name}" date="1761000000000" type="2" body="renamed?" /><call number="+15550100" contact_name="${name}" duration="60" date="1761000100000" type="2" /></smses>`
    expect(await upload('/api/comms/import', 'a.xml', backup('Sam'))).toMatchObject({ added: 2 })
    expect(await upload('/api/comms/import', 'b.xml', backup('Sam Smith'))).toMatchObject({ added: 0, duplicates: 2 })
    // WhatsApp times are to the minute: the same text twice in one is two messages, and stays two.
    const chat = '10/23/26, 9:41 PM - Ilya: ok\n10/23/26, 9:41 PM - Ilya: ok\n'
    expect(await upload('/api/comms/import', 'WhatsApp Chat with Ana.txt', chat)).toMatchObject({ added: 2 })
    expect(await upload('/api/comms/import', 'WhatsApp Chat with Ana.txt', chat)).toMatchObject({ added: 0, duplicates: 2 })

    const page = await req<{ messages: MessageDTO[]; more: boolean }>('GET', `/api/comms/messages?from=1750000000000&to=${Date.now() + 86_400_000}&limit=2`)
    expect([page.messages.length, page.more]).toEqual([2, true])

    // One person's conversation, and who the range's messages were with.
    const all = (await req<{ messages: MessageDTO[] }>('GET', `/api/comms/messages?from=1750000000000&to=${Date.now() + 86_400_000}`)).messages
    const who = all[0]!.counterpart
    const thread = (await req<{ messages: MessageDTO[] }>('GET', `/api/comms/messages?from=1750000000000&to=${Date.now() + 86_400_000}&with=${encodeURIComponent(who)}`)).messages
    expect(thread.length).toBe(all.filter((m) => m.counterpart === who).length)
    expect(thread.every((m) => m.counterpart === who)).toBe(true)
    const people = (await req<{ people: PersonDTO[] }>('GET', `/api/comms/people?from=1750000000000&to=${Date.now() + 86_400_000}`)).people
    expect(people.reduce((n, p) => n + p.out + p.in, 0)).toBe(all.length)
    expect(people.find((p) => p.identity === who)).toMatchObject({ last: Math.max(...thread.map((m) => m.at)) })
    expect(people.map((p) => p.out + p.in)).toEqual(people.map((p) => p.out + p.in).sort((a, b) => b - a))
  })

  it('rehashes messages imported under the old hashes, once, dropping what a renamed contact brought in twice', async () => {
    const { db } = await import('./db/client.ts')
    const { messages } = await import('./db/schema.ts')
    const { rehashMessages } = await import('./lib/comms/comms.ts')
    const { setSetting } = await import('./lib/settings.ts')
    const { eq } = await import('drizzle-orm')
    const old = (id: string, counterpart: string, snippet: string) => ({ id, channel: 'sms' as const, direction: 'out' as const, counterpart, subject: '', snippet, at: 1762000000000, durationS: null, importHash: `oldhash-${id}` })
    db.insert(messages).values([old('m1', 'Jo (+15550111)', 'same text'), old('m2', 'Joanna (+15550111)', 'same text'), old('m3', 'Jo (+15550111)', 'other text')]).run()
    setSetting('comms.hash', 1)
    expect(rehashMessages()).toMatchObject({ merged: 1 })
    expect(rehashMessages()).toEqual({ rehashed: 0, merged: 0 })
    expect(db.select().from(messages).where(eq(messages.at, 1762000000000)).all().map((m) => m.id).sort()).toEqual(['m2', 'm3'])
    // The backup they came from adds nothing now.
    const xml = '<smses><sms address="+15550111" contact_name="Joanna" date="1762000000000" type="2" body="same text" /><sms address="+15550111" contact_name="Joanna" date="1762000000000" type="2" body="other text" /></smses>'
    expect(await upload('/api/comms/import', 'old.xml', xml)).toMatchObject({ added: 0, duplicates: 2 })
  })
})

describe('search across the tabs', () => {
  it('finds what any tab holds by every word, newest first per kind', async () => {
    await req('POST', '/api/tasks', { text: 'Order the zebrawood veneer' })
    await req('POST', '/api/events', { title: 'Veneer delivery', startAt: local('2026-12-01', 9), endAt: local('2026-12-01', 10), location: 'Zebrawood Ltd' })
    await req('POST', '/api/finance/transactions', { date: '2026-12-02', amount: -18000, payee: 'Zebrawood Ltd', notes: 'veneer' })
    const find = async (q: string) => (await req<{ results: { kind: string; title: string; sub: string; date: string | null }[] }>('GET', `/api/search?q=${encodeURIComponent(q)}`)).results
    expect((await find('zebrawood veneer')).map((r) => [r.kind, r.title])).toEqual([
      ['task', 'Order the zebrawood veneer'],
      ['event', 'Veneer delivery'],
      ['transaction', 'Zebrawood Ltd'],
    ])
    expect((await find('ZEBRAWOOD ltd')).map((r) => r.kind)).toEqual(['event', 'transaction'])
    expect((await find('zebrawood ltd')).find((r) => r.kind === 'transaction')).toMatchObject({ sub: '-180.00', date: '2026-12-02' })
    // One letter is not a search; signs that mean something to LIKE are taken as they are.
    expect(await find('z')).toEqual([])
    expect(await find('100%_')).toEqual([])
  })
})

describe('digital activity', () => {
  /** A Chrome History file with the tables and columns the reader uses. */
  function fakeHistory(file: string, visits: [number, string, string, number][]) {
    mkdirSync(path.dirname(file), { recursive: true })
    const db = new Database(file)
    db.exec('CREATE TABLE urls (id INTEGER PRIMARY KEY, url TEXT, title TEXT); CREATE TABLE visits (id INTEGER PRIMARY KEY, url INTEGER, visit_time INTEGER, transition INTEGER)')
    visits.forEach(([id, url, title, transition], i) => {
      db.prepare('INSERT INTO urls (id, url, title) VALUES (?, ?, ?)').run(id, url, title)
      // Chrome time: µs since 1601.
      db.prepare('INSERT INTO visits (id, url, visit_time, transition) VALUES (?, ?, ?, ?)').run(id, id, (Date.parse('2026-10-22T10:00:00Z') + i * 60_000 + 11_644_473_600_000) * 1000, transition)
    })
    db.close()
  }

  it('imports Chrome visits incrementally, with YouTube watch pages as watches', async () => {
    const home = path.join(root, 'home', 'ip')
    const history = path.join(home, 'AppData', 'Local', 'Google', 'Chrome', 'User Data', 'Default', 'History')
    fakeHistory(history, [
      [1, 'https://example.com/a', 'Example', 0],
      [2, 'https://ads.example.net/frame', 'ad', 3], // a subframe
      [3, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10', '(2) Never Gonna Give You Up - YouTube', 1],
      [4, 'chrome://settings', 'Settings', 0],
    ])
    process.env.LOGTRACKER_AI_HOMES = home
    const { scanChrome } = await import('./lib/digital/chrome.ts')
    expect(await scanChrome()).toEqual({ added: 2, errors: [] })
    expect(await scanChrome()).toEqual({ added: 0, errors: [] })

    const range = `from=${Date.parse('2026-10-22T00:00:00Z')}&to=${Date.parse('2026-10-23T00:00:00Z')}`
    const visits = (await req<{ visits: WebVisitDTO[] }>('GET', `/api/digital/chrome/visits?${range}`)).visits
    expect(visits.map((v) => [v.title, v.profile])).toEqual([
      ['(2) Never Gonna Give You Up - YouTube', 'ip/Default'],
      ['Example', 'ip/Default'],
    ])
    const watches = (await req<{ watches: YtWatchDTO[] }>('GET', `/api/digital/youtube/watches?${range}`)).watches
    expect(watches.map((w) => [w.videoId, w.title, w.channel])).toEqual([['dQw4w9WgXcQ', 'Never Gonna Give You Up', null]])

    // Takeout knows the channel, and is the same watch.
    const takeout = [{ header: 'YouTube', title: 'Watched Never Gonna Give You Up', titleUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', subtitles: [{ name: 'Rick Astley' }], time: new Date(Date.parse('2026-10-22T10:02:30Z')).toISOString() }]
    expect(await upload('/api/digital/youtube/import', 'watch-history.json', JSON.stringify(takeout))).toEqual({ added: 0, errors: [] })
    expect((await req<{ watches: YtWatchDTO[] }>('GET', `/api/digital/youtube/watches?${range}`)).watches.map((w) => w.channel)).toEqual(['Rick Astley'])

    // Where the range went: visits per site, videos per channel.
    const sites = (await req<{ top: { name: string; count: number }[] }>('GET', `/api/digital/chrome/sites?${range}`)).top
    expect(sites.reduce((n, t) => n + t.count, 0)).toBeGreaterThanOrEqual(visits.length)
    expect(sites.map((t) => t.name)).toContain('www.youtube.com')
    expect(sites.every((t) => !t.name.includes('/'))).toBe(true)
    expect((await req<{ top: unknown[] }>('GET', `/api/digital/youtube/channels?${range}`)).top).toEqual([{ name: 'Rick Astley', count: 1 }])

    // Counted per local day by the database.
    const day = toIsoDate(new Date(Date.parse('2026-10-22T10:00:00Z')))
    expect((await req<{ days: { date: string; count: number }[] }>('GET', '/api/digital/chrome/days?from=2026-10-01')).days).toEqual([{ date: day, count: 2 }])

    // The profile is reset: Chrome numbers its visits from 1 again. What it still holds is not added twice, what is
    // new is added (it used to be dropped for good: its ids are under the one the import had reached).
    rmSync(history)
    fakeHistory(history, [
      [1, 'https://example.com/a', 'Example', 0],
      [2, 'https://example.com/new', 'New after reset', 0],
    ])
    expect(await scanChrome()).toEqual({ added: 1, errors: [] })
    expect(await scanChrome()).toEqual({ added: 0, errors: [] })
    expect((await req<{ visits: WebVisitDTO[]; more: boolean }>('GET', `/api/digital/chrome/visits?${range}`)).visits.map((v) => v.title)).toEqual(['(2) Never Gonna Give You Up - YouTube', 'New after reset', 'Example'])
  })

  it('shows visits that look the same within a minute once', async () => {
    const { collapseRepeats } = await import('./lib/digital/chrome.ts')
    const t = Date.parse('2026-10-22T20:57:00Z')
    const v = (id: number, at: number, title: string, url: string): WebVisitDTO => ({ id, at, title, url, profile: 'ip/Default', tags: [], area: null })
    const visits = [
      v(1, t + 50_000, 'Library', 'http://localhost:5173/b'),
      v(2, t + 20_000, 'Library', 'http://localhost:5173/a'),
      v(3, t + 10_000, 'Library', 'http://localhost:5174/'),
      v(4, t + 5_000, 'Other', 'http://localhost:5173/'),
      v(5, t - 1_000, 'Library', 'http://localhost:5173/'),
    ]
    expect(collapseRepeats(visits).map((x) => x.id)).toEqual([1, 3, 4, 5])
  })

  it('fills in missing channels from oEmbed', async () => {
    const { db } = await import('./db/client.ts')
    const { ytWatches } = await import('./db/schema.ts')
    db.insert(ytWatches).values({ at: 1, videoId: 'aaaaaaaaaaa', title: 't', channel: null, source: 'chrome' }).run()
    const { fillChannels } = await import('./lib/digital/youtube.ts')
    const fake = (async (url: string) => (String(url).includes('aaaaaaaaaaa') ? new Response(JSON.stringify({ author_name: 'Someone' })) : new Response('', { status: 404 }))) as typeof fetch
    expect(await fillChannels(fake)).toBe(1)
    expect(db.select().from(ytWatches).all().find((w) => w.videoId === 'aaaaaaaaaaa')?.channel).toBe('Someone')
  })
})

describe('tags on everything', () => {
  it('tags items of each kind; renaming and deleting a tag in Logs carries to them', async () => {
    const ev = await req<EventDTO>('POST', '/api/events', { title: 'Plumber', startAt: local('2026-11-02', 9), endAt: local('2026-11-02', 10), tags: ['Project/House'] })
    expect(ev.tags).toEqual(['project/house'])
    const occ = (await req<{ occurrences: OccurrenceDTO[] }>('GET', `/api/events/occurrences?from=${local('2026-11-01')}&to=${local('2026-11-03')}`)).occurrences
    expect(occ.find((o) => o.eventId === ev.id)?.tags).toEqual(['project/house'])

    const tx = await req<TransactionDTO>('POST', '/api/finance/transactions', { date: '2026-11-02', amount: -12000, payee: 'Plumber' })
    expect(tx.tags).toEqual([])
    expect(await req('PUT', '/api/taxonomy/items', { kind: 'transaction', ids: [tx.id], add: ['project/house', 'repairs'] })).toEqual({ changed: 1 })
    await req('PUT', '/api/taxonomy/items', { kind: 'transaction', ids: [tx.id], remove: ['repairs'] })
    const txs = async () => (await req<{ transactions: TransactionDTO[] }>('GET', '/api/finance/transactions?from=2026-11-01&to=2026-11-30')).transactions.find((t) => t.id === tx.id)!
    expect((await txs()).tags).toEqual(['project/house'])

    const msg = await req<MessageDTO>('POST', '/api/comms/messages', { channel: 'call', counterpart: 'Plumber', at: local('2026-11-01', 15), tags: ['project/house'] })
    expect(msg.tags).toEqual(['project/house'])
    await expect(req('PUT', '/api/taxonomy/items', { kind: 'bogus', ids: [], set: [] })).rejects.toThrow('400')

    // The tag is the Logs' own: it lists what the tabs hold under it.
    const tagList = async () => (await req<{ tags: { path: string; items: number; color: string | null }[] }>('GET', '/api/logs/tags')).tags
    expect((await tagList()).find((t) => t.path === 'project/house')).toMatchObject({ items: 3 })
    const held = await req<{ items: { kind: string; title: string }[]; counts: Record<string, number> }>('GET', '/api/taxonomy/items?tag=project/house')
    expect(held.counts).toMatchObject({ event: 1, transaction: 1, message: 1 })
    expect(held.items.map((i) => i.kind).sort()).toEqual(['event', 'message', 'transaction'])

    // A category, and a colour for the tag.
    await req('POST', '/api/logs/categories', { name: 'home' })
    await req('PUT', '/api/taxonomy/items', { kind: 'event', ids: [ev.id], area: 'home' })
    await req('PATCH', '/api/taxonomy/tags', { tag: 'project/house', color: '#d9a25f' })
    expect((await req<{ events: EventDTO[] }>('GET', '/api/events')).events.find((e) => e.id === ev.id)).toMatchObject({ area: 'home', tags: ['project/house'] })
    expect((await tagList()).find((t) => t.path === 'project/house')?.color).toBe('#d9a25f')

    await req('POST', '/api/logs/tags/rename', { from: 'project/house', to: 'project/home' })
    expect((await txs()).tags).toEqual(['project/home'])
    await req('POST', '/api/logs/tags/delete', { tag: 'project/home' })
    expect((await txs()).tags).toEqual([])
    expect((await req<{ events: EventDTO[] }>('GET', '/api/events')).events.find((e) => e.id === ev.id)?.tags).toEqual([])

    // Deleting something takes its links along.
    await req('PUT', '/api/taxonomy/items', { kind: 'transaction', ids: [tx.id], set: ['one-off'] })
    await req('DELETE', `/api/finance/transactions/${tx.id}`)
    expect((await tagList()).find((t) => t.path === 'one-off')).toBeUndefined()
  })

  it('tags what a rule matches, what is there and what comes in', async () => {
    const mk = (payee: string) => req<TransactionDTO>('POST', '/api/finance/transactions', { date: '2026-11-05', amount: -500, payee })
    const a = await mk('HOME DEPOT #12')
    await mk('Cafe')
    const made = await req<{ rule: { id: number }; tagged: number }>('POST', '/api/taxonomy/rules', { kind: 'transaction', field: 'payee', pattern: 'home depot', tag: 'project/house' })
    expect(made.tagged).toBe(1)
    const list = async () => (await req<{ transactions: TransactionDTO[] }>('GET', '/api/finance/transactions?from=2026-11-05&to=2026-11-05')).transactions
    expect((await list()).find((t) => t.id === a.id)?.tags).toEqual(['project/house'])
    // A statement line that comes in later.
    const csv = 'Date,Description,Amount\n2026-11-05,Home Depot 99,-20.00\n'
    await upload('/api/finance/import', 'statement.csv', csv)
    expect((await list()).filter((t) => t.tags.includes('project/house')).length).toBe(2)
    await expect(req('POST', '/api/taxonomy/rules', { kind: 'transaction', field: 'nope', pattern: 'x', tag: 'y' })).rejects.toThrow('400')
    await req('DELETE', `/api/taxonomy/rules/${made.rule.id}`)
    expect((await req<{ rules: unknown[] }>('GET', '/api/taxonomy/rules')).rules).toEqual([])
  })

  it('tags computer activity per 5-minute slot', async () => {
    // 9:02–9:13 touches the 9:00, 9:05 and 9:10 slots.
    expect(await req('PUT', '/api/taxonomy/activity', { from: local('2026-11-03', 9, 2), to: local('2026-11-03', 9, 13), tag: 'writing' })).toEqual({ slots: 3 })
    await req('PUT', '/api/taxonomy/activity', { from: local('2026-11-03', 9, 10), to: local('2026-11-03', 9, 20), tag: 'admin' })
    await req('PUT', '/api/taxonomy/activity', { from: local('2026-11-03', 9, 0), to: local('2026-11-03', 9, 5), tag: null })
    const slots = (await req<{ slots: { at: number; tag: string }[] }>('GET', `/api/taxonomy/activity?from=${local('2026-11-03')}&to=${local('2026-11-04')}`)).slots
    expect(slots.map((s) => [new Date(s.at).getMinutes(), s.tag])).toEqual([
      [5, 'writing'],
      [10, 'admin'],
      [15, 'admin'],
    ])
  })
})
