// The week and day views' arithmetic: where an event sits in a day's column, and events that overlap side by side.

export interface Timed {
  startAt: number
  endAt: number
}

export interface Placed<T> {
  item: T
  /** Where it starts and how long it runs, as shares of the day (0–1), cut to the day. */
  top: number
  height: number
  /** Which of `lanes` side-by-side columns it takes: events that overlap share the width. */
  lane: number
  lanes: number
}

/** A block is drawn at least this long, so a ten-minute event can still be read and grabbed. */
const MIN_MS = 25 * 60_000

/** The events of one day's column [dayStart, dayEnd), placed: overlapping ones next to each other. */
export function placeDay<T extends Timed>(items: T[], dayStart: number, dayEnd: number): Placed<T>[] {
  const length = dayEnd - dayStart
  const cut = items
    .filter((i) => i.startAt < dayEnd && i.endAt > dayStart)
    .map((item) => {
      const start = Math.max(item.startAt, dayStart)
      return { item, start, end: Math.min(dayEnd, Math.max(item.endAt, start + MIN_MS)) }
    })
    .sort((a, b) => a.start - b.start || b.end - a.end)
  const out: Placed<T>[] = []
  let cluster: { item: T; start: number; end: number; lane: number }[] = []
  let laneEnds: number[] = []
  let clusterEnd = -Infinity
  const flush = () => {
    for (const c of cluster) out.push({ item: c.item, top: (c.start - dayStart) / length, height: (c.end - c.start) / length, lane: c.lane, lanes: laneEnds.length })
    cluster = []
    laneEnds = []
  }
  for (const c of cut) {
    // Nothing before reaches this far: a new group, which has the whole width again.
    if (c.start >= clusterEnd) flush()
    let lane = laneEnds.findIndex((end) => end <= c.start)
    if (lane < 0) lane = laneEnds.push(c.end) - 1
    else laneEnds[lane] = c.end
    cluster.push({ ...c, lane })
    clusterEnd = Math.max(clusterEnd, c.end)
  }
  flush()
  return out
}

/** A moment moved by whole days and minutes, keeping the time of day across a clock change. */
export function shiftTime(t: number, days: number, minutes = 0): number {
  const d = new Date(t)
  d.setDate(d.getDate() + days)
  d.setMinutes(d.getMinutes() + minutes)
  return d.getTime()
}

/** Minutes rounded to the grid's step. */
export const snap = (minutes: number, step = 15) => Math.round(minutes / step) * step
