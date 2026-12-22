import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { GpsDayDTO, TravelDay } from '../shared/types.ts'
import { classifyDay, detectStays, fileDayBounds, simplify, totals, type Place } from './lib/gps/classify.ts'
import { parseGpx, type GpsPoint } from './lib/gps/gpx.ts'

const root = mkdtempSync(path.join(os.tmpdir(), 'logtracker-gps-'))
process.env.LOGTRACKER_DATA_DIR = path.join(root, 'data')
const gpsDir = path.join(root, 'data', 'gps')
let app: typeof import('./app.ts').app

// ── a synthetic day (local time −03:00) ─────────────────────────────────────

const DATE = '2026-09-17'
const DAY0 = Date.parse(`${DATE}T00:00:00-03:00`)
const at = (h: number, m = 0) => DAY0 + (h * 60 + m) * 60_000
const HOME = { lat: 44.63, lon: -63.89 }
const SHOP = { lat: 44.63, lon: -63.83 } // ~4.8 km east
const offset = (p: { lat: number; lon: number }, dEastM: number, dNorthM = 0) => ({
  lat: p.lat + dNorthM / 110_540,
  lon: p.lon + dEastM / (111_320 * Math.cos((p.lat * Math.PI) / 180)),
})

function stay(p: { lat: number; lon: number }, from: number, to: number): GpsPoint[] {
  const out: GpsPoint[] = []
  for (let t = from, i = 0; t < to; t += 5000, i++) {
    const j = offset(p, ((i * 7) % 21) - 10, ((i * 13) % 17) - 8) // ±10 m jitter
    out.push({ t, ...j })
  }
  return out
}

function travel(a: { lat: number; lon: number }, b: { lat: number; lon: number }, from: number, to: number): GpsPoint[] {
  const out: GpsPoint[] = []
  for (let t = from; t < to; t += 5000) {
    const f = (t - from) / (to - from)
    out.push({ t, lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f })
  }
  return out
}

const TURN = offset(HOME, 0, 2000) // 2 km north: the loop's turnaround
const dayPoints: GpsPoint[] = [
  ...stay(HOME, at(0), at(8)),
  ...travel(HOME, SHOP, at(8), at(8, 20)),
  ...stay(SHOP, at(8, 20), at(8, 40)),
  ...stay(offset(SHOP, 200), at(8, 40), at(8, 41)), // a minute across the parking lot
  ...stay(SHOP, at(8, 41), at(9)),
  ...travel(SHOP, HOME, at(9), at(9, 20)),
  ...stay(HOME, at(9, 20), at(12)),
  ...travel(HOME, TURN, at(12), at(12, 15)),
  ...travel(TURN, HOME, at(12, 15), at(12, 30)),
  ...stay(HOME, at(12, 30), at(14)),
  // 14:00–16:00: phone off
  ...stay(HOME, at(16), at(24)),
]

let nextId = 0
const newId = () => `place${++nextId}`

describe('GPS classification', () => {
  it('finds stays, tolerating jitter and a short excursion', () => {
    // A stay starts once within 120 m, a little before arriving: compare within 3 minutes.
    const stays = detectStays(dayPoints.filter((p) => p.t < at(14)))
    const expected = [
      [at(0), at(8)],
      [at(8, 20), at(9)], // the minute across the parking lot does not split it
      [at(9, 20), at(12)],
      [at(12, 30), at(14)],
    ]
    expect(stays).toHaveLength(expected.length)
    stays.forEach((s, i) => {
      expect(Math.abs(s.start - expected[i]![0]!)).toBeLessThanOrEqual(3 * 60_000)
      expect(Math.abs(s.end - expected[i]![1]!)).toBeLessThanOrEqual(3 * 60_000)
    })
  })

  it('labels the day A / A->B / B / B->A / A->A with a gap, tiling 24 h', () => {
    const day = classifyDay(dayPoints, { dayStart: DAY0, dayEnd: DAY0 + 86_400_000, places: [], newId })
    // The phone was off at home from 14:00 to 16:00 and came back on there: still at home, not a gap.
    expect(day.segments.map((s) => s.kind)).toEqual(['A', 'A->B', 'B', 'B->A', 'A', 'A->A', 'A'])
    expect(day.newPlaces).toHaveLength(2)
    expect(day.homebaseId).toBe(day.segments[0]!.placeId)
    const t = totals(day.segments)
    expect(Object.values(t).reduce((a, b) => a + b, 0)).toBe(86_400_000)
    expect(t.gap).toBeLessThan(5 * 60_000)
    const out = day.segments[1]!
    // 4.75 km between the two places, less what the stays at either end absorb.
    expect(out.distanceM).toBeGreaterThan(4300)
    expect(out.distanceM).toBeLessThan(4800)
    // A straight drive simplifies to its two ends; times are seconds since midnight.
    expect(out.path).toHaveLength(2)
    expect(Math.abs(out.path[0]![2] - 8 * 3600)).toBeLessThan(60)
  })

  it('keeps a gap when the logger comes back somewhere else, and takes a night without signal as the night at home', () => {
    // Off at the shop at 10:00, back on at home at 13:00: where the three hours went is not known.
    const moved = classifyDay([...stay(HOME, at(0), at(9, 30)), ...travel(HOME, SHOP, at(9, 30), at(9, 50)), ...stay(SHOP, at(9, 50), at(10)), ...stay(HOME, at(13), at(24))], { dayStart: DAY0, dayEnd: DAY0 + 86_400_000, places: [], newId })
    expect(moved.segments.map((s) => s.kind)).toEqual(['A', 'A->B', 'B', 'gap', 'A'])
    expect(totals(moved.segments).gap).toBeGreaterThanOrEqual(3 * 3_600_000 - 60_000)

    // At home till 01:00, no signal indoors till 07:00, then out to the shop for the rest of the day: home is where
    // the night was spent, though the shop has the longer stay on record.
    const night = classifyDay([...stay(HOME, at(0), at(1)), ...stay(HOME, at(7), at(7, 30)), ...travel(HOME, SHOP, at(7, 30), at(7, 50)), ...stay(SHOP, at(7, 50), at(24))], { dayStart: DAY0, dayEnd: DAY0 + 86_400_000, places: [], newId })
    expect(night.segments.map((s) => s.kind)).toEqual(['A', 'A->B', 'B'])
    expect(night.homebaseId).toBe(night.segments[0]!.placeId)
    expect(night.segments[0]!.end - night.segments[0]!.start).toBeGreaterThan(7 * 3_600_000)
  })

  it('takes a day as this computer has it, clock changes included, unless the file is from another time zone', () => {
    const local = (date: string) => new Date(`${date}T00:00:00`).getTime()
    expect(fileDayBounds('2026-11-01', 'Z')).toEqual([local('2026-11-01'), local('2026-11-02')])
    const pad = (n: number) => String(Math.abs(n)).padStart(2, '0')
    const offsetOf = (date: string) => {
      const m = -new Date(`${date}T00:00:00`).getTimezoneOffset()
      return `${m < 0 ? '-' : '+'}${pad(Math.trunc(m / 60))}:${pad(m % 60)}`
    }
    expect(fileDayBounds('2026-11-01', offsetOf('2026-11-01'))).toEqual([local('2026-11-01'), local('2026-11-02')])
    // Far from here: that zone's midnight, and 24 hours.
    const far = offsetOf('2026-06-10') === '+13:00' ? '-11:00' : '+13:00'
    const there = Date.parse(`2026-06-10T00:00:00${far}`)
    expect(fileDayBounds('2026-06-10', far)).toEqual([there, there + 86_400_000])
  })

  it('reuses known places and honours a homebase picked by hand', () => {
    const first = classifyDay(dayPoints, { dayStart: DAY0, dayEnd: DAY0 + 86_400_000, places: [], newId })
    const places: Place[] = first.newPlaces
    const shop = first.segments[2]!.placeId!
    const again = classifyDay(dayPoints, { dayStart: DAY0, dayEnd: DAY0 + 86_400_000, places, homebaseId: shop, newId })
    expect(again.newPlaces).toEqual([])
    expect(again.segments.slice(0, 4).map((s) => s.kind)).toEqual(['B', 'B->A', 'A', 'A->B'])
  })

  it('simplifies paths within tolerance', () => {
    const wiggly = Array.from({ length: 100 }, (_, i) => ({ t: i, ...offset(HOME, i * 10, i % 2) }))
    expect(simplify(wiggly).length).toBe(2)
  })
})

// ── files and API ───────────────────────────────────────────────────────────

const iso = (t: number) => new Date(t - 3 * 3_600_000).toISOString().replace('Z', '-03:00')
const gpx = (points: GpsPoint[]) =>
  `<?xml version="1.0"?><gpx version="1.0"><trk><trkseg>${points
    .map((p) => `<trkpt lat="${p.lat}" lon="${p.lon}"><time>${iso(p.t)}</time><hdop>0.8</hdop><src>gps</src></trkpt>\n`)
    .join('')}<trkpt lat="1" lon="1"><time>${iso(at(5))}</time><src>network</src></trkpt></trkseg></trk></gpx>`

async function req<T>(method: string, url: string, body?: unknown): Promise<{ status: number; json: T }> {
  const res = await app.request(url, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  return { status: res.status, json: (await res.json()) as T }
}

beforeAll(async () => {
  mkdirSync(gpsDir, { recursive: true })
  writeFileSync(path.join(gpsDir, '20260917.gpx'), gpx(dayPoints))
  app = (await import('./app.ts')).app
})
// Databases closed first: Windows can't delete open database files.
afterAll(async () => {
  await (await import('./db/testing.ts')).removeDataDir(root)
})

describe('GPS files', () => {
  it('parses GPX, dropping network fixes', () => {
    const t = parseGpx(gpx(dayPoints.slice(0, 3)))
    expect(t).toMatchObject({ offset: '-03:00', dropped: 1 })
    expect(t.points).toHaveLength(3)
  })

  it('scans data/gps once per file version and serves the timetable', async () => {
    expect((await req('POST', '/api/gps/scan')).json).toMatchObject({ processed: 1, unchanged: 0, errors: [] })
    expect((await req('POST', '/api/gps/scan')).json).toMatchObject({ processed: 0, unchanged: 1 })
    const { json: day } = await req<GpsDayDTO>('GET', `/api/gps/day/${DATE}`)
    expect(day.segments.map((s) => s.kind)).toEqual(['A', 'A->B', 'B', 'B->A', 'A', 'A->A', 'A'])
    expect(day.places.map((p) => p.id).sort()).toEqual([day.homebaseId, day.segments[2]!.placeId].sort())
    expect((await req<{ days: { date: string }[] }>('GET', '/api/gps/days')).json.days.map((d) => d.date)).toEqual([DATE])
  })

  it('sums distance and time on the move per day for the dashboard', async () => {
    const { json: day } = await req<GpsDayDTO>('GET', `/api/gps/day/${DATE}`)
    const moving = day.segments.filter((s) => ['A->B', 'B->B', 'B->A', 'A->A'].includes(s.kind))
    const { json } = await req<{ days: TravelDay[] }>('GET', `/api/gps/travel?from=2026-09-11&to=${DATE}`)
    expect(json.days).toEqual([
      { date: DATE, distanceM: moving.reduce((n, s) => n + s.distanceM, 0), movingMs: moving.reduce((n, s) => n + s.end - s.start, 0) },
    ])
    expect(json.days[0]!.distanceM).toBeGreaterThan(0)
    expect((await req<{ days: TravelDay[] }>('GET', '/api/gps/travel?from=2026-09-18&to=2026-09-24')).json.days).toEqual([])
    expect((await req('GET', '/api/gps/travel?from=2026-09-18&to=2026-09-11')).status).toBe(400)
  })

  it('names places and re-classifies a day around a hand-picked homebase', async () => {
    const { json: day } = await req<GpsDayDTO>('GET', `/api/gps/day/${DATE}`)
    const shop = day.segments[2]!.placeId!
    await req('PATCH', `/api/gps/places/${shop}`, { name: 'Hardware store' })
    const { json: moved } = await req<GpsDayDTO>('PUT', `/api/gps/day/${DATE}/homebase`, { placeId: shop })
    expect(moved).toMatchObject({ homebaseId: shop, homebaseOverride: true })
    expect(moved.places.find((p) => p.id === shop)!.name).toBe('Hardware store')
    expect(moved.segments[0]!.kind).toBe('B')
    // A rescan of the unchanged file keeps the override; null returns to the overnight guess.
    const { json: back } = await req<GpsDayDTO>('PUT', `/api/gps/day/${DATE}/homebase`, { placeId: null })
    expect(back).toMatchObject({ homebaseId: day.homebaseId, homebaseOverride: false })
  })

  it('groups rows into trips, merging overlaps, kept across a re-classify', async () => {
    const { json: day } = await req<GpsDayDTO>('GET', `/api/gps/day/${DATE}`)
    expect(day.trips).toEqual([])
    const [out, , back] = day.segments.slice(1, 4) // A->B, B, B->A: the morning errand
    const { json: one } = await req<GpsDayDTO>('POST', `/api/gps/day/${DATE}/trips`, { start: out!.start, end: day.segments[2]!.end })
    expect(one.trips).toEqual([{ id: expect.any(String), note: '', start: out!.start, end: day.segments[2]!.end, tags: [], area: null }])
    await req('PUT', '/api/taxonomy/items', { kind: 'trip', ids: [one.trips[0]!.id], set: ['errands'] })
    // Overlapping the first one: one trip over both, keeping its tags.
    const { json: merged } = await req<GpsDayDTO>('POST', `/api/gps/day/${DATE}/trips`, { start: day.segments[2]!.start, end: back!.end })
    expect(merged.trips).toEqual([{ id: expect.any(String), note: '', start: out!.start, end: back!.end, tags: ['errands'], area: null }])
    const { json: later } = await req<GpsDayDTO>('PUT', `/api/gps/day/${DATE}/homebase`, { placeId: null })
    expect(later.trips).toEqual(merged.trips)
    expect((await req('POST', `/api/gps/day/${DATE}/trips`, { start: back!.end, end: out!.start })).status).toBe(400)
    const { json: none } = await req<GpsDayDTO>('DELETE', `/api/gps/day/${DATE}/trips/${merged.trips[0]!.id}`)
    expect(none.trips).toEqual([])
    expect((await req('DELETE', `/api/gps/day/${DATE}/trips/${merged.trips[0]!.id}`)).status).toBe(404)
  })

  it('accounts for a day: a tagged place, a block with a note, a correction, a merged place', async () => {
    const day = async () => (await req<GpsDayDTO>('GET', `/api/gps/day/${DATE}`)).json
    const first = await day()
    expect(first.accountedMs).toBe(0)
    expect(first.segments.every((s) => !s.accounted)).toBe(true)
    const home = first.homebaseId!
    const shop = first.segments[2]!.placeId!

    // Home is tagged once: every stay there is accounted for.
    await req('PUT', '/api/taxonomy/items', { kind: 'place', ids: [home], set: ['home'] })
    const tagged = await day()
    expect(tagged.segments.map((s) => s.accounted)).toEqual([true, false, false, false, true, false, true])
    expect(tagged.places.find((p) => p.id === home)!.tags).toEqual(['home'])

    // The errand (out, the shop, back) is one block with a note; the walk is a block of one row with a tag.
    const errand = (await req<GpsDayDTO>('POST', `/api/gps/day/${DATE}/trips`, { start: first.segments[1]!.start, end: first.segments[3]!.end })).json.trips[0]!
    expect((await req<GpsDayDTO>('PATCH', `/api/gps/day/${DATE}/trips/${errand.id}`, { note: 'groceries' })).json.trips[0]).toMatchObject({ note: 'groceries' })
    const walk = (await req<GpsDayDTO>('POST', `/api/gps/day/${DATE}/trips`, { start: first.segments[5]!.start, end: first.segments[5]!.end })).json.trips[1]!
    expect((await day()).segments[5]!.accounted).toBe(false) // a block that says nothing does not account for it
    await req('PUT', '/api/taxonomy/items', { kind: 'trip', ids: [walk.id], set: ['health/walk'] })
    const done = await day()
    expect(done.segments.every((s) => s.accounted)).toBe(true)
    expect(done.accountedMs).toBe(done.dayEnd - done.dayStart)
    const year = (await req<{ days: { date: string; totalMs: number; accountedMs: number }[] }>('GET', '/api/gps/accounted?from=2026-01-01&to=2026-12-31')).json.days
    expect(year).toEqual([{ date: DATE, totalMs: 86_400_000, accountedMs: 86_400_000 }])
    expect((await req<{ date: string | null }>('GET', `/api/gps/accounted/next?date=2026-01-01`)).json.date).toBeNull()

    // The stop at the shop was really travel all the way (the GPS made a stay of a traffic jam): corrected, and back.
    const jam = (await req<GpsDayDTO>('POST', `/api/gps/day/${DATE}/corrections`, { start: first.segments[2]!.start, end: first.segments[2]!.end, kind: 'move', placeId: null })).json
    expect(jam.segments[2]).toMatchObject({ corrected: true, placeId: null })
    expect(jam.segments.map((s) => s.kind)).toEqual(['A', 'A->B', 'B->B', 'B->A', 'A', 'A->A', 'A'])
    // Saying the whole errand was spent at home joins it to the stays on either side.
    const atHome = (await req<GpsDayDTO>('POST', `/api/gps/day/${DATE}/corrections`, { start: first.segments[1]!.start, end: first.segments[3]!.end, kind: 'stay', placeId: home })).json
    expect(atHome.segments.map((s) => s.kind)).toEqual(['A', 'A->A', 'A'])
    expect(atHome.segments[0]).toMatchObject({ corrected: true, end: first.segments[4]!.end })
    // Corrections survive the day being read again from its file, and come off on request.
    await req('PUT', `/api/gps/day/${DATE}/homebase`, { placeId: null })
    expect((await day()).segments).toHaveLength(3)
    const back = (await req<GpsDayDTO>('POST', `/api/gps/day/${DATE}/corrections/remove`, { start: first.dayStart, end: first.dayEnd })).json
    expect(back.segments.map((s) => s.kind)).toEqual(['A', 'A->B', 'B', 'B->A', 'A', 'A->A', 'A'])
    expect((await req('POST', `/api/gps/day/${DATE}/corrections`, { start: 1, end: 2, kind: 'stay', placeId: null })).status).toBe(400)

    // The long stay at home cut in two: the same stay twice, each half a row of its own, and one again when joined.
    const long = back.segments[4]!
    const at = long.start + 60 * 60_000
    const cut = (await req<GpsDayDTO>('POST', `/api/gps/day/${DATE}/split`, { at })).json
    expect(cut.segments.map((s) => s.kind)).toEqual(['A', 'A->B', 'B', 'B->A', 'A', 'A', 'A->A', 'A'])
    expect([cut.segments[4]!.end, cut.segments[5]!.start, cut.segments[5]!.cut, cut.segments[5]!.end]).toEqual([at, at, true, long.end])
    expect(cut.totals).toEqual(back.totals)
    expect((await req('POST', `/api/gps/day/${DATE}/split`, { at: long.start })).status).toBe(400)
    const joined = (await req<GpsDayDTO>('POST', `/api/gps/day/${DATE}/split/remove`, { start: long.start, end: long.end })).json
    expect(joined.segments).toHaveLength(7)

    // A block running through later days: one block, tagged once, on each day it takes in.
    const { db } = await import('./db/client.ts')
    const { gpsDays, gpsSegments } = await import('./db/schema.ts')
    const NEXT = '2026-09-18'
    const nextStart = first.dayStart + 86_400_000
    db.insert(gpsDays).values({ date: NEXT, sourceStamp: 'x', dayStart: nextStart, homebaseId: home, homebaseOverride: false, pointCount: 0, processedAt: 0 }).run()
    db.insert(gpsSegments).values({ date: NEXT, idx: 0, kind: 'gap', startAt: nextStart, endAt: nextStart + 86_400_000, placeId: null, fromPlaceId: null, toPlaceId: null, distanceM: 0, path: [] }).run()
    const away = (await req<GpsDayDTO>('PATCH', `/api/gps/day/${DATE}/trips/${walk.id}`, { through: NEXT })).json.trips.find((t) => t.id === walk.id)!
    expect(away).toMatchObject({ start: first.segments[5]!.start, end: nextStart + 86_400_000, tags: ['health/walk'] })
    const next = (await req<GpsDayDTO>('GET', `/api/gps/day/${NEXT}`)).json
    expect(next.trips.map((t) => t.id)).toEqual([walk.id])
    expect(next.segments[0]!.accounted).toBe(true)
    expect((await req<{ days: { date: string; accountedMs: number }[] }>('GET', `/api/gps/accounted?from=${NEXT}&to=${NEXT}`)).json.days).toEqual([{ date: NEXT, totalMs: 86_400_000, accountedMs: 86_400_000 }])
    expect((await req('PATCH', `/api/gps/day/${DATE}/trips/${walk.id}`, { through: '2026-09-01' })).status).toBe(400)
    // Back to the day it starts on.
    expect((await req<GpsDayDTO>('PATCH', `/api/gps/day/${DATE}/trips/${walk.id}`, { through: DATE })).json.trips.find((t) => t.id === walk.id)!.end).toBe(first.dayEnd)
    db.delete(gpsDays).where((await import('drizzle-orm')).eq(gpsDays.date, NEXT)).run()

    // The shop and home are "one place": merged, the shop's stays are home's, also when the day is read again.
    const places = (await req<{ places: { id: string; days: number; tags: string[] }[] }>('GET', '/api/gps/places')).json.places
    expect(places.map((p) => [p.id, p.days])).toEqual([[home, 1], [shop, 1]])
    expect((await req('DELETE', `/api/gps/places/${shop}`)).status).toBe(400) // there are stays at it
    await req('POST', `/api/gps/places/${shop}/merge`, { into: home })
    expect((await day()).segments[2]).toMatchObject({ placeId: home })
    expect((await req<{ places: unknown[] }>('GET', '/api/gps/places')).json.places).toHaveLength(1)
    await req('PUT', `/api/gps/day/${DATE}/homebase`, { placeId: null })
    const merged = await day()
    expect(new Set(merged.segments.map((s) => s.placeId).filter(Boolean))).toEqual(new Set([home]))
    expect(merged.segments.every((s) => s.accounted || s.kind !== 'A')).toBe(true)
  })
})
