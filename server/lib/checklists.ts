import { and, asc, eq, gte, inArray, isNotNull, isNull, lt, lte, sql } from 'drizzle-orm'
import { isDue, listProgress, type ChecklistBody, type ChecklistDayDTO, type ChecklistDTO, type ChecklistItemBody, type ChecklistSource, type ChecklistStats } from '../../shared/checklists.ts'
import { shiftDate, toIsoDate, today } from '../../shared/dates.ts'
import { newId } from '../../shared/id.ts'
import { db } from '../db/client.ts'
import { aiChats, checklistItems, checklistMarks, checklists, checklistWeekdays, tasks, webVisits, ytWatches } from '../db/schema.ts'
import type { Tagged } from '../../shared/taxonomy.ts'
import { entryTasksDone } from './tasks.ts'
import { dropItems, retag, tagged, taggedOne, tagNew, tagsFor, untagged } from './taxonomy.ts'
import { notFound } from './validate.ts'

// Daily checklists: the lists and their items, what was done of each item per day, and the counts sourced items
// take from logtracker's data (AI prompts, YouTube watches, Chrome visits, tasks done).

type ListRow = typeof checklists.$inferSelect
type ItemRow = typeof checklistItems.$inferSelect

const toDTO = (c: ListRow & Tagged, items: ItemRow[]): ChecklistDTO => ({
  id: c.id,
  title: c.title,
  startDate: c.startDate,
  endDate: c.endDate,
  weekdays: c.weekdays,
  archived: c.archived,
  tags: c.tags,
  area: c.area,
  items: items.map((i) => ({ id: i.id, label: i.label, target: i.target, source: i.source as ChecklistSource | null })),
})

const currentItems = (listId?: string) =>
  db
    .select()
    .from(checklistItems)
    .where(and(isNull(checklistItems.removedDate), listId ? eq(checklistItems.checklistId, listId) : undefined))
    .orderBy(asc(checklistItems.position))
    .all()

export function listChecklists(): ChecklistDTO[] {
  const items = currentItems()
  return tagged('checklist', db.select().from(checklists).orderBy(asc(checklists.position)).all()).map((c) => toDTO(c, items.filter((i) => i.checklistId === c.id)))
}

const listRow = (id: string) => db.select().from(checklists).where(eq(checklists.id, id)).get() ?? notFound('checklist')

export const getChecklist = (id: string): ChecklistDTO => toDTO(taggedOne('checklist', listRow(id)), currentItems(id))

/**
 * Saves a checklist's items in the given order: ones with a known id are updated, others added (counting from
 * `addedDate`), and missing ones removed. A removed item that was ticked before today is kept for those days.
 */
function saveItems(listId: string, items: ChecklistItemBody[], addedDate: string) {
  const t = today()
  const existing = new Set(currentItems(listId).map((i) => i.id))
  const keep = new Set(items.map((i) => i.id).filter((id) => id && existing.has(id)))
  for (const id of existing) {
    if (keep.has(id)) continue
    db.delete(checklistMarks)
      .where(and(eq(checklistMarks.itemId, id), gte(checklistMarks.date, t)))
      .run()
    const ticked = db.select({ id: checklistMarks.itemId }).from(checklistMarks).where(eq(checklistMarks.itemId, id)).get()
    if (ticked) db.update(checklistItems).set({ removedDate: t }).where(eq(checklistItems.id, id)).run()
    else db.delete(checklistItems).where(eq(checklistItems.id, id)).run()
  }
  const before = new Map(currentItems(listId).map((i) => [i.id, i]))
  items.forEach((i, idx) => {
    const cols = { label: i.label, target: i.target, source: i.source, position: idx + 1 }
    const was = i.id && keep.has(i.id) ? before.get(i.id) : undefined
    if (!was) {
      db.insert(checklistItems).values({ id: newId(), checklistId: listId, ...cols, addedDate, createdAt: Date.now() }).run()
      return
    }
    // A new target or source counts from today: the days already ticked keep the item as it was then. The old item
    // ends today and a new one takes its place, with today's ticks.
    const past = (was.target !== i.target || was.source !== i.source) && db.select({ d: checklistMarks.date }).from(checklistMarks).where(and(eq(checklistMarks.itemId, was.id), lt(checklistMarks.date, t))).get()
    if (!past) {
      db.update(checklistItems).set(cols).where(eq(checklistItems.id, was.id)).run()
      return
    }
    const id = newId()
    db.insert(checklistItems).values({ id, checklistId: listId, ...cols, addedDate: t, createdAt: Date.now() }).run()
    db.update(checklistMarks).set({ itemId: id }).where(and(eq(checklistMarks.itemId, was.id), gte(checklistMarks.date, t))).run()
    db.update(checklistItems).set({ removedDate: t }).where(eq(checklistItems.id, was.id)).run()
  })
}

export function createChecklist(b: ChecklistBody): ChecklistDTO {
  const id = newId()
  const now = Date.now()
  const last = db.select({ p: sql<number | null>`max(${checklists.position})` }).from(checklists).get()
  db.transaction(() => {
    const [{ items, ...cols }, tags] = untagged(b)
    tagNew('checklist', id, tags)
    db.insert(checklists)
      .values({ id, ...cols, position: (last?.p ?? 0) + 1, createdAt: now, updatedAt: now })
      .run()
    // Items of a new checklist count from its first day, so earlier days can be filled in too.
    saveItems(id, items, b.startDate)
  })
  return getChecklist(id)
}

export function updateChecklist(id: string, b: Partial<ChecklistBody> & { archived?: boolean }): ChecklistDTO {
  const before = listRow(id)
  db.transaction(() => {
    const [{ items, ...cols }, tags] = untagged(b)
    retag('checklist', id, tags)
    db.update(checklists)
      .set({ ...cols, ...(cols.archived !== undefined && cols.archived !== before.archived && { archivedAt: cols.archived ? Date.now() : null }), updatedAt: Date.now() })
      .where(eq(checklists.id, id))
      .run()
    // New weekdays count from today: the days gone by keep the ones they had.
    if (cols.weekdays !== undefined && cols.weekdays !== before.weekdays && before.startDate < today()) {
      db.insert(checklistWeekdays).values({ checklistId: id, fromDate: '', weekdays: before.weekdays }).onConflictDoNothing().run()
      db.insert(checklistWeekdays)
        .values({ checklistId: id, fromDate: today(), weekdays: cols.weekdays })
        .onConflictDoUpdate({ target: [checklistWeekdays.checklistId, checklistWeekdays.fromDate], set: { weekdays: cols.weekdays } })
        .run()
    }
    const start = cols.startDate ?? before.startDate
    // The items it started with move along with its first day.
    if (start !== before.startDate)
      db.update(checklistItems)
        .set({ addedDate: start })
        .where(and(eq(checklistItems.checklistId, id), eq(checklistItems.addedDate, before.startDate)))
        .run()
    // Items added later count from today (or its first day, if that's still ahead).
    if (items) saveItems(id, items, today() > start ? today() : start)
  })
  return getChecklist(id)
}

export function reorderChecklists(ids: string[]) {
  db.transaction(() => ids.forEach((id, i) => db.update(checklists).set({ position: i + 1 }).where(eq(checklists.id, id)).run()))
}

export function deleteChecklist(id: string) {
  listRow(id)
  db.delete(checklists).where(eq(checklists.id, id)).run()
  dropItems('checklist', [id])
}

/** What was done of an item on a day, by hand. */
export function setMark(itemId: string, date: string, count: number) {
  db.select({ id: checklistItems.id }).from(checklistItems).where(eq(checklistItems.id, itemId)).get() ?? notFound('checklist item')
  if (count <= 0) db.delete(checklistMarks).where(and(eq(checklistMarks.itemId, itemId), eq(checklistMarks.date, date))).run()
  else
    db.insert(checklistMarks)
      .values({ itemId, date, count, updatedAt: Date.now() })
      .onConflictDoUpdate({ target: [checklistMarks.itemId, checklistMarks.date], set: { count, updatedAt: Date.now() } })
      .run()
}

const localMidnight = (date: string) => new Date(date + 'T00:00:00').getTime()

/** Per source, per day in [from, to]: what logtracker's data counts for it. */
function autoCounts(sources: Set<string>, from: string, to: string): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>()
  const start = localMidnight(from)
  const end = localMidnight(shiftDate(to, 1))
  const tallyDays = (source: string, times: Iterable<number>) => {
    const days = new Map<string, number>()
    for (const t of times) if (t >= start && t < end) days.set(toIsoDate(new Date(t)), (days.get(toIsoDate(new Date(t))) ?? 0) + 1)
    out.set(source, days)
  }
  if (sources.has('ai-prompts')) {
    // A chat started before `from` can have prompts in the range.
    const rows = db.select({ times: aiChats.promptTimes }).from(aiChats).where(gte(aiChats.updatedAt, start)).all()
    tallyDays('ai-prompts', rows.flatMap((r) => r.times))
  }
  if (sources.has('youtube-watched'))
    tallyDays(
      'youtube-watched',
      db.select({ at: ytWatches.at }).from(ytWatches).where(and(gte(ytWatches.at, start), lt(ytWatches.at, end))).all().map((r) => r.at),
    )
  if (sources.has('chrome-pages'))
    tallyDays(
      'chrome-pages',
      db.select({ at: webVisits.at }).from(webVisits).where(and(gte(webVisits.at, start), lt(webVisits.at, end))).all().map((r) => r.at),
    )
  if (sources.has('tasks-done'))
    tallyDays(
      'tasks-done',
      [
        ...db
          .select({ at: tasks.doneAt })
          .from(tasks)
          .where(and(isNotNull(tasks.doneAt), gte(tasks.doneAt, start), lt(tasks.doneAt, end)))
          .all()
          .map((r) => r.at!),
        ...entryTasksDone(start, end).map((t) => t.doneAt!),
      ],
    )
  return out
}

/** Each day in [from, to], with the checklists due that day (an archived one on the days before it was archived) and the items they had. */
export function checklistDays(from: string, to: string): ChecklistDayDTO[] {
  const lists = db
    .select()
    .from(checklists)
    .orderBy(asc(checklists.position))
    .all()
    .map((c) => ({ ...c, shownBefore: !c.archived ? null : c.archivedAt ? toIsoDate(new Date(c.archivedAt)) : '' }))
    .filter((c) => c.shownBefore === null || c.shownBefore > from)
  const items = lists.length
    ? db
        .select()
        .from(checklistItems)
        .where(
          inArray(
            checklistItems.checklistId,
            lists.map((c) => c.id),
          ),
        )
        .orderBy(asc(checklistItems.position))
        .all()
    : []
  const marks = new Map<string, number>()
  if (items.length)
    for (const m of db
      .select()
      .from(checklistMarks)
      .where(
        and(
          gte(checklistMarks.date, from),
          lte(checklistMarks.date, to),
          inArray(
            checklistMarks.itemId,
            items.map((i) => i.id),
          ),
        ),
      )
      .all())
      marks.set(`${m.itemId}|${m.date}`, m.count)
  const auto = autoCounts(new Set(items.map((i) => i.source).filter((s) => s != null)), from, to)

  // The weekdays each list had over time, oldest first.
  const schedules = new Map<string, { fromDate: string; weekdays: number }[]>()
  for (const w of db.select().from(checklistWeekdays).orderBy(asc(checklistWeekdays.fromDate)).all()) schedules.set(w.checklistId, [...(schedules.get(w.checklistId) ?? []), w])
  const weekdaysOn = (c: ListRow, date: string) => schedules.get(c.id)?.findLast((w) => w.fromDate <= date)?.weekdays ?? c.weekdays
  const listTags = tagsFor('checklist', lists.map((c) => c.id))
  const days: ChecklistDayDTO[] = []
  for (let date = from; date <= to; date = shiftDate(date, 1)) {
    const dayLists = lists
      .filter((c) => c.shownBefore === null || date < c.shownBefore)
      .map((c) => ({ c, due: isDue({ ...c, weekdays: weekdaysOn(c, date) }, date) }))
      .map(({ c, due }) => ({
        id: c.id,
        title: c.title,
        tags: listTags.get(c.id) ?? [],
        // A day it was not due on (its first day or its weekdays changed since) still shows what was ticked then.
        items: items
          .filter((i) => i.checklistId === c.id && (marks.has(`${i.id}|${date}`) || (due && (i.removedDate == null || date < i.removedDate) && date >= i.addedDate)))
          .map((i) => ({
            id: i.id,
            label: i.label,
            target: i.target,
            source: i.source as ChecklistSource | null,
            count: marks.get(`${i.id}|${date}`) ?? 0,
            auto: i.source ? (auto.get(i.source)?.get(date) ?? 0) : null,
          })),
      }))
      .filter((l) => l.items.length)
    days.push({ date, lists: dayLists })
  }
  return days
}

const STREAK_DAYS = 120
const RATE_DAYS = 30

/**
 * How each checklist has been going up to `to`: the days in a row it was done whenever it was due (a day still in
 * progress does not break the run), and the share of its due days in the last 30 that were done.
 */
export function checklistStats(to: string): ChecklistStats[] {
  const days = checklistDays(shiftDate(to, -(STREAK_DAYS - 1)), to).reverse() // newest first
  const out = new Map<string, ChecklistStats & { open: boolean }>()
  days.forEach((d, back) => {
    for (const l of d.lists) {
      const s = out.get(l.id) ?? { id: l.id, streak: 0, due: 0, done: 0, open: true }
      out.set(l.id, s)
      const done = listProgress(l.items) >= 1
      if (back < RATE_DAYS) {
        s.due++
        if (done) s.done++
      }
      if (s.open) {
        if (done) s.streak++
        else if (back > 0) s.open = false
      }
    }
  })
  return [...out.values()].map(({ open: _o, ...s }) => s)
}
