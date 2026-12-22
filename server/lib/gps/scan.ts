import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { and, asc, between, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, ne, or, sql } from 'drizzle-orm'
import { shiftDate } from '../../../shared/dates.ts'
import type { GpsAccountedDay, GpsCorrection, GpsDayDTO, GpsKind, GpsPlaceDTO, GpsPlaceInfo, TravelDay } from '../../../shared/types.ts'
import { DATA_DIR, db } from '../../db/client.ts'
import { gpsDays, gpsOverrides, gpsPlaces, gpsSegments, gpsTrips } from '../../db/schema.ts'
import { areasFor, changeItems, dropItems, tagged, tagNew, tagsFor } from '../taxonomy.ts'
import { getSetting, setSetting } from '../settings.ts'
import { noUndo } from '../undo.ts'
import { bad, notFound } from '../validate.ts'
import { withZip } from '../zip.ts'
import { accountedFor, classifyDay, fileDayBounds, layOver, totals, type Override } from './classify.ts'
import { parseGpx } from './gpx.ts'

// GPS files land in data/gps/, dropped by hand or imported from Google Drive (./drive.ts): one file per
// day named YYYYMMDD(.zip|.gpx), as GPSLogger writes them. Each changed file is classified once.

export const GPS_DIR = process.env.LOGTRACKER_GPS_DIR ? path.resolve(process.env.LOGTRACKER_GPS_DIR) : path.join(DATA_DIR, 'gps')

/** The day a GPS file covers, from its name; null for other files. */
export function gpsFileDate(name: string): string | null {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})\.(zip|gpx)$/i.exec(name)
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null
}

interface SourceFile {
  date: string
  file: string
  stamp: string
}

function sourceFiles(): SourceFile[] {
  let names: string[]
  try {
    names = readdirSync(GPS_DIR)
  } catch {
    return []
  }
  return names.flatMap((name) => {
    const date = gpsFileDate(name)
    if (!date) return []
    const file = path.join(GPS_DIR, name)
    const st = statSync(file)
    return [{ date, file, stamp: `${Math.round(st.mtimeMs)}:${st.size}` }]
  })
}

function readGpx(file: string): string {
  if (!file.toLowerCase().endsWith('.zip')) return readFileSync(file, 'utf8')
  return withZip(file, (members) => {
    const gpx = members.find((m) => m.name.toLowerCase().endsWith('.gpx'))
    if (!gpx) throw new Error(`${path.basename(file)}: no .gpx inside`)
    return gpx.read().toString('utf8')
  })
}

/** Classifies one day's file and replaces its timeline. `homebaseId` undefined keeps an earlier override. */
function processDay(src: SourceFile, homebaseId?: string | null) {
  const { points, offset } = parseGpx(readGpx(src.file))
  const [dayStart, dayEnd] = fileDayBounds(src.date, offset)
  const prev = db.select().from(gpsDays).where(eq(gpsDays.date, src.date)).get()
  const override = homebaseId !== undefined ? homebaseId : prev?.homebaseOverride ? prev.homebaseId : null
  // A place merged into another still marks its spot, for the other.
  const places = db.select({ id: gpsPlaces.id, lat: gpsPlaces.lat, lon: gpsPlaces.lon, mergedInto: gpsPlaces.mergedInto }).from(gpsPlaces).all().map((p) => ({ id: p.mergedInto ?? p.id, lat: p.lat, lon: p.lon }))
  const day = classifyDay(points, { dayStart, dayEnd, places, homebaseId: override, newId: randomUUID })
  const now = Date.now()

  db.transaction(() => {
    for (const p of day.newPlaces) db.insert(gpsPlaces).values({ ...p, name: null, createdAt: now }).run()
    const row = { sourceStamp: src.stamp, dayStart, homebaseId: day.homebaseId, homebaseOverride: !!override, pointCount: points.length, processedAt: now }
    db.insert(gpsDays)
      .values({ date: src.date, ...row })
      .onConflictDoUpdate({ target: gpsDays.date, set: row })
      .run()
    db.delete(gpsSegments).where(eq(gpsSegments.date, src.date)).run()
    day.segments.forEach((s, idx) =>
      db
        .insert(gpsSegments)
        .values({ date: src.date, idx, kind: s.kind, startAt: s.start, endAt: s.end, placeId: s.placeId, fromPlaceId: s.fromPlaceId, toPlaceId: s.toPlaceId, distanceM: s.distanceM, path: s.path })
        .run(),
    )
  })
}

// 2: a logger gone quiet and back at the same place is a stay; days follow the clock changes.
const CLASSIFIER = 2

let scanning: Promise<{ processed: number; unchanged: number; errors: string[] }> | null = null

/** Processes new and changed day files, oldest first so places are numbered in order. Concurrent calls share one run. */
export function scanGps() {
  return (scanning ??= (async () => {
    // After a change to how days are read (CLASSIFIER), every day is read again; trips and place names stay.
    const current = getSetting<number>('gps.classifier', 1) === CLASSIFIER
    const known = new Map(current ? db.select({ date: gpsDays.date, stamp: gpsDays.sourceStamp }).from(gpsDays).all().map((d) => [d.date, d.stamp]) : [])
    const result = { processed: 0, unchanged: 0, errors: [] as string[] }
    for (const src of sourceFiles().sort((a, b) => a.date.localeCompare(b.date))) {
      if (known.get(src.date) === src.stamp) {
        result.unchanged++
        continue
      }
      try {
        noUndo(() => processDay(src)) // a scan is not the user's change
        result.processed++
      } catch (err) {
        result.errors.push(`${path.basename(src.file)}: ${(err as Error).message}`)
      }
      // A day takes ~0.1 s; let requests through between days.
      await new Promise((r) => setImmediate(r))
    }
    if (!current && !result.errors.length) noUndo(() => setSetting('gps.classifier', CLASSIFIER))
    return result
  })().finally(() => (scanning = null)))
}

/** Like scanGps, but a scan already running (which may have listed the folder too early) is waited out first. */
export async function rescanGps() {
  await scanning?.catch(() => {})
  return scanGps()
}

// ── queries ────────────────────────────────────────────────────────────────

export function listDays(): { date: string; totals: Record<GpsKind, number> }[] {
  const segs = db.select({ date: gpsSegments.date, kind: gpsSegments.kind, start: gpsSegments.startAt, end: gpsSegments.endAt }).from(gpsSegments).all()
  const byDate = new Map<string, { kind: GpsKind; start: number; end: number }[]>()
  for (const s of segs) byDate.set(s.date, [...(byDate.get(s.date) ?? []), { ...s, kind: s.kind as GpsKind }])
  return [...byDate].sort(([a], [b]) => a.localeCompare(b)).map(([date, list]) => ({ date, totals: totals(list) }))
}

const MOVING: GpsKind[] = ['A->B', 'B->B', 'B->A', 'A->A']

/** Distance and time on the move per day in [from, to], for days with GPS data. */
export function travelDays(from: string, to: string): TravelDay[] {
  const segs = db
    .select({ date: gpsSegments.date, start: gpsSegments.startAt, end: gpsSegments.endAt, distanceM: gpsSegments.distanceM })
    .from(gpsSegments)
    .where(and(between(gpsSegments.date, from, to), inArray(gpsSegments.kind, MOVING)))
    .all()
  const days = new Map(db.select({ date: gpsDays.date }).from(gpsDays).where(between(gpsDays.date, from, to)).all().map(({ date }) => [date, { date, distanceM: 0, movingMs: 0 }]))
  for (const s of segs) {
    const d = days.get(s.date)
    if (!d) continue
    d.distanceM += s.distanceM
    d.movingMs += s.end - s.start
  }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date))
}

type SegmentRow = typeof gpsSegments.$inferSelect

const toSegment = (r: SegmentRow) => ({ kind: r.kind as GpsKind, start: r.startAt, end: r.endAt, placeId: r.placeId, fromPlaceId: r.fromPlaceId, toPlaceId: r.toPlaceId, distanceM: r.distanceM, path: r.path })
const toOverride = (o: typeof gpsOverrides.$inferSelect): Override => ({ start: o.startAt, end: o.endAt, kind: o.kind, placeId: o.placeId })

/** The places that say what time there is for: the ones with a tag or a category. */
function saidPlaces(ids: string[]): Set<string> {
  const tags = tagsFor('place', ids)
  const areas = areasFor('place', ids)
  return new Set(ids.filter((id) => tags.get(id)?.length || areas.get(id)))
}

/** Blocks that take in some of the stretch start–end: one may run over several days. */
const overlapping = (start: number, end: number) => and(lt(gpsTrips.startAt, end), gt(gpsTrips.endAt, start))

export function getDay(date: string): GpsDayDTO | null {
  const day = db.select().from(gpsDays).where(eq(gpsDays.date, date)).get()
  if (!day) return null
  const rows = db.select().from(gpsSegments).where(eq(gpsSegments.date, date)).orderBy(asc(gpsSegments.idx)).all()
  const overrides = db.select().from(gpsOverrides).where(eq(gpsOverrides.date, date)).orderBy(asc(gpsOverrides.createdAt)).all()
  const laid = layOver(rows.map(toSegment), overrides.map(toOverride), day.homebaseId, day.dayStart)
  const ids = [...new Set(laid.flatMap((s) => [s.placeId, s.fromPlaceId, s.toPlaceId]).concat(day.homebaseId).filter((x): x is string => !!x))]
  const places: GpsPlaceDTO[] = ids.length
    ? tagged('place', db.select({ id: gpsPlaces.id, lat: gpsPlaces.lat, lon: gpsPlaces.lon, name: gpsPlaces.name }).from(gpsPlaces).where(inArray(gpsPlaces.id, ids)).all())
    : []
  const trips = tagged('trip', db.select({ id: gpsTrips.id, start: gpsTrips.startAt, end: gpsTrips.endAt, note: gpsTrips.note }).from(gpsTrips).where(overlapping(laid[0]?.start ?? day.dayStart, laid.at(-1)?.end ?? day.dayStart + 86_400_000)).orderBy(asc(gpsTrips.startAt)).all())
  const said = new Set(places.filter((p) => p.tags.length || p.area).map((p) => p.id))
  const accounted = accountedFor(laid, trips.map((t) => ({ start: t.start, end: t.end, says: !!(t.tags.length || t.area || t.note) })), said)
  const segments = laid.map((s, i) => ({ ...s, accounted: accounted[i]! }))
  return {
    date,
    dayStart: day.dayStart,
    dayEnd: segments.at(-1)?.end ?? day.dayStart + 86_400_000,
    accountedMs: segments.reduce((n, s) => n + (s.accounted ? s.end - s.start : 0), 0),
    homebaseId: day.homebaseId,
    homebaseOverride: day.homebaseOverride,
    pointCount: day.pointCount,
    segments,
    places,
    trips,
    totals: totals(segments),
  }
}

/** How much of each day with GPS in [from, to] is accounted for. */
export function accountedDays(from: string, to: string): GpsAccountedDay[] {
  const days = db.select({ date: gpsDays.date, homebaseId: gpsDays.homebaseId }).from(gpsDays).where(between(gpsDays.date, from, to)).orderBy(asc(gpsDays.date)).all()
  if (!days.length) return []
  const group = <T extends { date: string }>(rows: T[]) => {
    const m = new Map<string, T[]>()
    for (const r of rows) m.set(r.date, [...(m.get(r.date) ?? []), r])
    return m
  }
  const segs = group(db.select().from(gpsSegments).where(between(gpsSegments.date, from, to)).orderBy(asc(gpsSegments.date), asc(gpsSegments.idx)).all())
  const overs = group(db.select().from(gpsOverrides).where(between(gpsOverrides.date, from, to)).orderBy(asc(gpsOverrides.createdAt)).all())
  const dayStarts = db.select({ start: gpsDays.dayStart }).from(gpsDays).where(between(gpsDays.date, from, to)).all().map((d) => d.start)
  const tripRows = tagged('trip', db.select({ id: gpsTrips.id, start: gpsTrips.startAt, end: gpsTrips.endAt, note: gpsTrips.note }).from(gpsTrips).where(overlapping(Math.min(...dayStarts), Math.max(...dayStarts) + 2 * 86_400_000)).all())
  const said = saidPlaces(db.select({ id: gpsPlaces.id }).from(gpsPlaces).all().map((p) => p.id))
  return days.map((d) => {
    const laid = layOver((segs.get(d.date) ?? []).map(toSegment), (overs.get(d.date) ?? []).map(toOverride), d.homebaseId)
    const ok = accountedFor(laid, tripRows.map((t) => ({ start: t.start, end: t.end, says: !!(t.tags.length || t.area || t.note) })), said)
    return { date: d.date, totalMs: laid.reduce((n, s) => n + s.end - s.start, 0), accountedMs: laid.reduce((n, s, i) => n + (ok[i] ? s.end - s.start : 0), 0) }
  })
}

/** The nearest day after `date` (or before it, going back) with GPS that is not fully accounted for. */
export function nextOpenDay(date: string, back = false): string | null {
  // A year at a time, as far as there are days.
  const edge = db.select({ date: gpsDays.date }).from(gpsDays).orderBy(back ? asc(gpsDays.date) : desc(gpsDays.date)).limit(1).get()?.date
  if (!edge) return null
  let from = shiftDate(date, back ? -1 : 1)
  while (back ? from >= edge : from <= edge) {
    const to = shiftDate(from, back ? -365 : 365)
    const days = back ? accountedDays(to, from).reverse() : accountedDays(from, to)
    const open = days.find((d) => d.accountedMs < d.totalMs)
    if (open) return open.date
    from = shiftDate(to, back ? -1 : 1)
  }
  return null
}

// ── corrections ────────────────────────────────────────────────────────────

/** Says what the stretch start–end of a day really was; corrections it overlaps give way to it. */
export function addOverride(date: string, o: { start: number; end: number; kind: GpsCorrection; placeId: string | null }) {
  if (!db.select().from(gpsDays).where(eq(gpsDays.date, date)).get()) notFound('GPS day')
  if (o.kind === 'stay' && !(o.placeId && db.select().from(gpsPlaces).where(eq(gpsPlaces.id, o.placeId)).get())) bad('a stay needs a place')
  db.transaction((tx) => {
    // One that lies inside the new one is gone; one that sticks out stays under it (the new one is laid over it).
    tx.delete(gpsOverrides).where(and(eq(gpsOverrides.date, date), gte(gpsOverrides.startAt, o.start), lte(gpsOverrides.endAt, o.end))).run()
    tx.insert(gpsOverrides).values({ id: randomUUID(), date, startAt: o.start, endAt: o.end, kind: o.kind, placeId: o.kind === 'stay' ? o.placeId : null, createdAt: Date.now() }).run()
  })
}

/** Cuts the row the moment `at` falls in in two, so each half can go in a block of its own. */
export function splitAt(date: string, at: number) {
  const day = getDay(date) ?? notFound('GPS day')
  if (!day.segments.some((s) => at > s.start && at < s.end)) bad('that time is not inside a row of this day')
  db.insert(gpsOverrides).values({ id: randomUUID(), date, startAt: at, endAt: at, kind: 'split', placeId: null, createdAt: Date.now() }).run()
}

/** Joins the rows cut by hand inside the stretch start–end again. */
export function removeSplits(date: string, start: number, end: number): number {
  return db.delete(gpsOverrides).where(and(eq(gpsOverrides.date, date), eq(gpsOverrides.kind, 'split'), gt(gpsOverrides.startAt, start), lt(gpsOverrides.startAt, end))).run().changes
}

/** Takes the corrections off the stretch start–end: what the GPS said shows again. */
export function removeOverrides(date: string, start: number, end: number): number {
  return db.delete(gpsOverrides).where(and(eq(gpsOverrides.date, date), lt(gpsOverrides.startAt, end), gt(gpsOverrides.endAt, start))).run().changes
}

// ── places ─────────────────────────────────────────────────────────────────

/** Every place, most stayed at first. */
export function listPlaces(): GpsPlaceInfo[] {
  const stays = db
    .select({ placeId: gpsSegments.placeId, days: sql<number>`count(distinct ${gpsSegments.date})`, stayedMs: sql<number>`sum(${gpsSegments.endAt} - ${gpsSegments.startAt})`, lastDate: sql<string>`max(${gpsSegments.date})` })
    .from(gpsSegments)
    .where(isNotNull(gpsSegments.placeId))
    .groupBy(gpsSegments.placeId)
    .all()
  const by = new Map(stays.map((s) => [s.placeId!, s]))
  const rows = db.select({ id: gpsPlaces.id, lat: gpsPlaces.lat, lon: gpsPlaces.lon, name: gpsPlaces.name }).from(gpsPlaces).where(isNull(gpsPlaces.mergedInto)).all()
  return tagged('place', rows)
    .map((p) => ({ ...p, days: by.get(p.id)?.days ?? 0, stayedMs: by.get(p.id)?.stayedMs ?? 0, lastDate: by.get(p.id)?.lastDate ?? null }))
    .sort((a, b) => b.stayedMs - a.stayedMs)
}

const place = (id: string) => db.select().from(gpsPlaces).where(eq(gpsPlaces.id, id)).get() ?? notFound('place')

/** Makes `id` the same place as `into`: every stay and trip at it becomes one at `into`, now and when days are read again. */
export function mergePlace(id: string, into: string) {
  if (id === into) bad('a place cannot be merged into itself')
  place(id)
  if (place(into).mergedInto) bad('that place was merged into another itself')
  db.transaction((tx) => {
    tx.update(gpsSegments).set({ placeId: into }).where(eq(gpsSegments.placeId, id)).run()
    tx.update(gpsSegments).set({ fromPlaceId: into }).where(eq(gpsSegments.fromPlaceId, id)).run()
    tx.update(gpsSegments).set({ toPlaceId: into }).where(eq(gpsSegments.toPlaceId, id)).run()
    tx.update(gpsDays).set({ homebaseId: into }).where(eq(gpsDays.homebaseId, id)).run()
    tx.update(gpsOverrides).set({ placeId: into }).where(eq(gpsOverrides.placeId, id)).run()
    // Places merged into this one before follow it.
    tx.update(gpsPlaces).set({ mergedInto: into }).where(or(eq(gpsPlaces.id, id), eq(gpsPlaces.mergedInto, id))).run()
  })
  dropItems('place', [id])
}

/** Removes a place nothing was at (one made by a stay since corrected, say). */
export function deletePlace(id: string) {
  place(id)
  const used = db.select({ n: sql<number>`count(*)` }).from(gpsSegments).where(or(eq(gpsSegments.placeId, id), eq(gpsSegments.fromPlaceId, id), eq(gpsSegments.toPlaceId, id))).get()!.n
  if (used) bad('There are stays or trips at this place: merge it into another instead')
  db.transaction((tx) => {
    tx.delete(gpsOverrides).where(eq(gpsOverrides.placeId, id)).run()
    tx.delete(gpsPlaces).where(or(eq(gpsPlaces.id, id), eq(gpsPlaces.mergedInto, id))).run()
  })
  dropItems('place', [id])
}

export function renamePlace(id: string, name: string | null) {
  const res = db.update(gpsPlaces).set({ name }).where(eq(gpsPlaces.id, id)).run()
  if (!res.changes) notFound('place')
}

/** Sets (or clears, with null) the day's homebase by hand and re-classifies the day. */
export function setHomebase(date: string, placeId: string | null) {
  const src = sourceFiles().find((s) => s.date === date) ?? notFound('GPS file for that day')
  if (placeId && !db.select().from(gpsPlaces).where(eq(gpsPlaces.id, placeId)).get()) bad('unknown place')
  processDay(src, placeId)
}

/**
 * Groups the stretch start–end into a block; blocks it overlaps are merged into it. `date` is the day it starts on;
 * it may end on a later one (a journey of several days is one block, tagged once).
 */
export function addTrip(date: string, start: number, end: number) {
  if (!db.select().from(gpsDays).where(eq(gpsDays.date, date)).get()) notFound('GPS day')
  db.transaction((tx) => {
    const overlap = overlapping(start, end)
    // The merged trip keeps the tags and category of the trips it takes in.
    const taken = tagged('trip', tx.select().from(gpsTrips).where(overlap).orderBy(asc(gpsTrips.startAt)).all())
    for (const t of taken) {
      start = Math.min(start, t.startAt)
      end = Math.max(end, t.endAt)
    }
    tx.delete(gpsTrips).where(overlap).run()
    dropItems('trip', taken.map((t) => t.id))
    const id = randomUUID()
    const note = [...new Set(taken.map((t) => t.note).filter(Boolean))].join('; ')
    // It belongs to the day it starts on (one taken in may have started earlier).
    const first = taken.find((t) => t.startAt === start)?.date ?? date
    tx.insert(gpsTrips).values({ id, date: first, startAt: start, endAt: end, note, createdAt: Date.now() }).run()
    tagNew('trip', id, { tags: [...new Set(taken.flatMap((t) => t.tags))], area: taken.find((t) => t.area)?.area ?? null })
  })
}

/** What a block was for, in words. */
export function noteTrip(id: string, note: string) {
  const res = db.update(gpsTrips).set({ note }).where(eq(gpsTrips.id, id)).run()
  if (!res.changes) notFound('trip')
}

/**
 * Makes a block run through the day `through` (to its last row, or to the midnight after it when there is no GPS
 * for that day), or back to the end of the day it starts on. Blocks it comes to overlap are merged into it.
 */
export function extendTrip(id: string, through: string) {
  const t = db.select().from(gpsTrips).where(eq(gpsTrips.id, id)).get() ?? notFound('trip')
  if (through < t.date) bad('a block cannot end before the day it starts on')
  const last = db.select({ end: sql<number | null>`max(${gpsSegments.endAt})` }).from(gpsSegments).where(eq(gpsSegments.date, through)).get()?.end
  const end = last ?? new Date(`${shiftDate(through, 1)}T00:00:00`).getTime()
  if (end <= t.startAt) bad('a block cannot end before it starts')
  db.transaction((tx) => {
    const others = tagged('trip', tx.select().from(gpsTrips).where(and(overlapping(t.startAt, end), ne(gpsTrips.id, id))).all())
    const mine = tagged('trip', [t])[0]!
    tx.delete(gpsTrips).where(inArray(gpsTrips.id, others.map((o) => o.id).concat('-'))).run()
    dropItems('trip', others.map((o) => o.id))
    tx.update(gpsTrips)
      .set({ endAt: Math.max(end, ...others.map((o) => o.endAt)), note: [...new Set([t.note, ...others.map((o) => o.note)].filter(Boolean))].join('; ') })
      .where(eq(gpsTrips.id, id))
      .run()
    if (others.length) changeItems({ kind: 'trip', ids: [id], set: [...new Set([...mine.tags, ...others.flatMap((o) => o.tags)])] })
  })
}

export function deleteTrip(id: string) {
  const res = db.delete(gpsTrips).where(eq(gpsTrips.id, id)).run()
  if (!res.changes) notFound('trip')
  dropItems('trip', [id])
}
