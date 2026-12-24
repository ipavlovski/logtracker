import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { formatJournalDate, toIsoDate } from '../../../shared/dates.ts'
import type { GpsCorrection, GpsDayDTO, GpsKind, GpsPlaceInfo, GpsTripDTO } from '../../../shared/types.ts'
import { api, unwrap } from '../../api.ts'
import { useFetch, useTicker } from '../../hooks/useFetch.ts'
import { useRevision } from '../../state/bus.ts'
import { useDay } from '../../state/day.ts'
import { useTagColor } from '../../state/taxonomy.ts'
import { notify } from '../../state/ui.ts'
import { useThemeKind } from '../../themes/state.ts'
import { DateInput } from '../DatePicker/DateInput.tsx'
import { TagCell } from '../Taxonomy/Taxonomy.tsx'
import { clock, duration, isMove, isStay, KIND_CODE, KIND_LABEL, KIND_ORDER, kindColor, km, placeNamer, type Theme } from './kinds.ts'
import { MapSync } from './MapSync.tsx'
import { AccountedYear, Places } from './Accounted.tsx'
import { MapView } from './MapView.tsx'
import styles from './Map.module.css'

/** The Map tab: a day's GPS as stays and trips, on a map and as a timetable. The day is shared with the Activity tab.
 *  The aim is a day accounted for: every row either in a block (rows grouped by hand, one or several) that has a tag
 *  or a note, or a stay at a place that is tagged itself (home, the office). Rows not accounted for carry a mark; the
 *  header jumps to the nearest day that has some, and the year view shows every day's share. What the GPS got wrong
 *  is corrected by selecting rows and saying what they were. */
export function MapTab() {
  const [date, goTo] = useDay()
  const theme = useThemeKind()
  const rev = useRevision()
  const [bump, setBump] = useState(0)
  const [syncOpen, setSyncOpen] = useState(false)
  const [yearOpen, setYearOpen] = useState(false)
  const [placesOpen, setPlacesOpen] = useState(false)
  const changed = useCallback(() => setBump((b) => b + 1), [])
  const jump = (back: boolean) =>
    unwrap(api.gps.accounted.next.$get({ query: { date, ...(back ? { back: '1' } : {}) } })).then(
      (r) => (r.date ? goTo(r.date) : notify(back ? 'Every earlier day is accounted for.' : 'Every later day is accounted for.')),
      (err: Error) => notify(err.message),
    )
  // Imports from Google Drive run in the background (and from the sync window): refetch when one finishes.
  const tick = useTicker(syncOpen ? 3000 : 60_000)
  const { data: drive } = useFetch(`gpsdrive|${tick}`, (signal) => unwrap(api.gps.drive.status.$get({}, { init: { signal } })))
  const synced = drive?.running ? 'running' : drive?.lastSync
  const { data: day, error, loading } = useFetch<GpsDayDTO>(`gps|${date}|${rev}|${bump}|${synced}`, (signal) =>
    unwrap(api.gps.day[':date'].$get({ param: { date } }, { init: { signal } })),
  )
  const { data: days } = useFetch(`gpsdays|${bump}|${synced}`, (signal) => unwrap(api.gps.days.$get({}, { init: { signal } })))
  const shown = day?.date === date ? day : undefined

  const scan = () =>
    unwrap(api.gps.scan.$post()).then(
      (r) => {
        notify(r.errors.length ? r.errors.join('\n') : `GPS: ${r.processed} day(s) processed, ${r.unchanged} unchanged`)
        setBump((b) => b + 1)
      },
      (err: Error) => notify(err.message),
    )

  // Nearest days with data, for days without.
  const near = useMemo(() => {
    const list = days?.days.map((d) => d.date) ?? []
    return { before: list.filter((d) => d < date).at(-1), after: list.find((d) => d > date) }
  }, [days, date])

  return (
    <div className={styles.frame}>
      <header className={styles.header}>
        <h2>Map</h2>
        <DateInput
          className={styles.date}
          value={date}
          onChange={(e) => e.target.value && goTo(e.target.value)}
          aria-label="Map date"
        />
        <div className={styles.actions}>
          {near.before && (
            <button onClick={() => goTo(near.before!)} title={`Previous day with GPS: ${formatJournalDate(near.before)}`}>
              ‹
            </button>
          )}
          {near.after && (
            <button onClick={() => goTo(near.after!)} title={`Next day with GPS: ${formatJournalDate(near.after)}`}>
              ›
            </button>
          )}
          <button onClick={() => void jump(true)} title="The nearest earlier day with something not accounted for">
            ‹ open
          </button>
          <button onClick={() => void jump(false)} title="The nearest later day with something not accounted for">
            open ›
          </button>
          <button className={yearOpen ? styles.on : ''} onClick={() => setYearOpen((v) => !v)} title="How much of each day of the year is accounted for">
            Year
          </button>
          <button onClick={() => setPlacesOpen(true)} title="Every place: name, tag, merge">
            Places
          </button>
          <button onClick={scan} title="Process new or changed files in data/gps/">
            Scan
          </button>
          <button className={styles.iconButton} onClick={() => setSyncOpen(true)} title="Map sync: import GPS files from Google Drive" aria-label="Map sync settings">
            <CogIcon />
          </button>
        </div>
      </header>
      {syncOpen && <MapSync onClose={() => setSyncOpen(false)} />}
      {placesOpen && <Places onClose={() => setPlacesOpen(false)} onChanged={changed} goTo={goTo} />}
      {yearOpen && <AccountedYear date={date} goTo={goTo} stamp={`${rev}|${bump}|${synced}`} />}
      {shown ? (
        <Day key={shown.date} day={shown} theme={theme} onChange={changed} />
      ) : loading && !error ? (
        <div className={styles.placeholder} />
      ) : (
        <p className={styles.empty}>
          No GPS for {formatJournalDate(date)}. Import GPSLogger files from Google Drive with the ⚙ button, or drop them (<code>YYYYMMDD.zip</code> or <code>.gpx</code>) the data folder’s{' '}
          <code>gps/</code> folder and press Scan.
        </p>
      )}
    </div>
  )
}

function Day({ day, theme, onChange }: { day: GpsDayDTO; theme: Theme; onChange: () => void }) {
  const [hovered, setHovered] = useState<number | null>(null)
  const [hoveredTrip, setHoveredTrip] = useState<GpsTripDTO | null>(null)
  // Clicked rows: a click sets both ends, Shift+click moves the focus end.
  const [sel, setSel] = useState<{ anchor: number; focus: number } | null>(null)
  const lo = sel ? Math.min(sel.anchor, sel.focus) : -1
  const hi = sel ? Math.max(sel.anchor, sel.focus) : -1
  const selected = useMemo(() => (lo < 0 ? [] : Array.from({ length: hi - lo + 1 }, (_, k) => lo + k)), [lo, hi])
  const tripOf = useMemo(() => day.segments.map((s) => tripAt(day.trips, (s.start + s.end) / 2)), [day])
  // The selection is exactly one trip: its button removes it; a longer selection gets one that adds a trip.
  const selTrip = lo >= 0 && tripOf[lo] && tripOf[lo] === tripOf[hi] && tripOf[lo - 1] !== tripOf[lo] && tripOf[hi + 1] !== tripOf[hi] ? tripOf[lo] : null
  const tagColor = useTagColor()
  const tripColor = (t: GpsTripDTO) => (t.tags[0] ? tagColor(t.tags[0]) : undefined)
  const name = useMemo(
    () => placeNamer(day.places, day.homebaseId, day.segments.flatMap((s) => [s.placeId, s.fromPlaceId, s.toPlaceId])),
    [day],
  )
  const onHover = useCallback((i: number | null) => setHovered(i), [])
  const onSelect = useCallback((i: number) => setSel({ anchor: i, focus: i }), [])
  const click = (i: number, shift: boolean) => {
    if (shift && sel) setSel({ ...sel, focus: i })
    else if (i >= lo && i <= hi) setSel(null)
    else setSel({ anchor: i, focus: i })
  }

  // The row whose place name is being edited in place (Enter or leaving the field saves, Esc cancels).
  const [renaming, setRenaming] = useState<number | null>(null)
  const rename = (placeId: string, next: string) => {
    setRenaming(null)
    if (next.trim() === name(placeId)) return
    unwrap(api.gps.places[':id'].$patch({ param: { id: placeId }, json: { name: next.trim() } })).then(onChange, (err: Error) => notify(err.message))
  }
  const setHomebase = (placeId: string | null) =>
    unwrap(api.gps.day[':date'].homebase.$put({ param: { date: day.date }, json: { placeId } })).then(onChange, (err: Error) => notify(err.message))

  // Every place, for saying where a stretch was spent.
  const { data: all } = useFetch(`gps-places|${day.date}`, (signal) => unwrap(api.gps.places.$get({}, { init: { signal } })))
  const placeLabel = (p: GpsPlaceInfo) => p.name ?? (p.id === day.homebaseId ? 'Home' : day.places.some((x) => x.id === p.id) ? name(p.id) : `${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}`)
  const correct = (kind: GpsCorrection, placeId: string | null = null) =>
    unwrap(api.gps.day[':date'].corrections.$post({ param: { date: day.date }, json: { start: day.segments[lo]!.start, end: day.segments[hi]!.end, kind, placeId } })).then(() => (setSel(null), onChange()), (err: Error) => notify(err.message))
  const uncorrect = () =>
    unwrap(api.gps.day[':date'].corrections.remove.$post({ param: { date: day.date }, json: { start: day.segments[lo]!.start, end: day.segments[hi]!.end } })).then(() => (setSel(null), onChange()), (err: Error) => notify(err.message))
  const setNote = (t: GpsTripDTO, note: string) =>
    note.trim() !== t.note && unwrap(api.gps.day[':date'].trips[':id'].$patch({ param: { date: day.date, id: t.id }, json: { note } })).then(onChange, (err: Error) => notify(err.message))
  // One row selected can be cut in two at a time of day; rows cut inside a selection can be joined again.
  const [splitTime, setSplitTime] = useState('')
  const one = lo >= 0 && lo === hi ? day.segments[lo]! : null
  const hhmm = (t: number) => `${String(new Date(t).getHours()).padStart(2, '0')}:${String(new Date(t).getMinutes()).padStart(2, '0')}`
  useEffect(() => setSplitTime(one ? hhmm(Math.round((one.start + one.end) / 2 / 60_000) * 60_000) : ''), [one?.start, one?.end]) // eslint-disable-line react-hooks/exhaustive-deps
  /** The moment inside the row that the time of day typed names (a row may run past midnight). */
  const splitMoment = (s: { start: number; end: number }) => {
    const [h, m] = splitTime.split(':').map(Number)
    if (h === undefined || m === undefined || Number.isNaN(h) || Number.isNaN(m)) return null
    const d = new Date(s.start)
    for (let k = 0; k < 3; k++) {
      const at = new Date(d.getFullYear(), d.getMonth(), d.getDate() + k, h, m).getTime()
      if (at > s.start && at < s.end) return at
    }
    return null
  }
  const split = () => {
    const at = one && splitMoment(one)
    if (!at) return notify(`Pick a time between ${clock(one!.start)} and ${clock(one!.end)}`)
    unwrap(api.gps.day[':date'].split.$post({ param: { date: day.date }, json: { at } })).then(() => (setSel(null), onChange()), (err: Error) => notify(err.message))
  }
  const joinable = lo >= 0 && day.segments.slice(lo + 1, hi + 1).some((s) => s.cut)
  const join = () =>
    unwrap(api.gps.day[':date'].split.remove.$post({ param: { date: day.date }, json: { start: day.segments[lo]!.start, end: day.segments[hi]!.end } })).then(() => (setSel(null), onChange()), (err: Error) => notify(err.message))
  /** A block may run on over the next days: through the end of the day picked. */
  const through = (t: GpsTripDTO, date: string) =>
    date && unwrap(api.gps.day[':date'].trips[':id'].$patch({ param: { date: day.date, id: t.id }, json: { through: date } })).then(onChange, (err: Error) => notify(err.message))
  const dayOf = (t: number) => toIsoDate(new Date(t))
  const placeOf = (id: string | null) => day.places.find((p) => p.id === id)
  const share = Math.floor((day.accountedMs / Math.max(1, day.dayEnd - day.dayStart)) * 100)
  const open = day.segments.filter((s) => !s.accounted).length

  const addTrip = () =>
    unwrap(api.gps.day[':date'].trips.$post({ param: { date: day.date }, json: { start: day.segments[lo]!.start, end: day.segments[hi]!.end } })).then(onChange, (err: Error) =>
      notify(err.message),
    )
  const removeTrip = (id: string) =>
    unwrap(api.gps.day[':date'].trips[':id'].$delete({ param: { date: day.date, id } })).then(onChange, (err: Error) => notify(err.message))
  const tripTitle = (t: GpsTripDTO) => {
    const rows = day.segments.filter((_, i) => tripOf[i] === t)
    const when = (at: number) => (at < day.dayStart || at > day.dayEnd ? `${dayOf(at === t.end ? at - 1 : at).slice(5)} ${clock(at)}` : clock(at))
    return `Block ${when(t.start)}–${when(t.end)} · ${duration(t.end - t.start)}, ${km(rows.reduce((n, s) => n + s.distanceM, 0))}${t.start < day.dayStart || t.end > day.dayEnd ? ' on this day' : ''}`
  }

  const travelled = day.segments.reduce((n, s) => n + s.distanceM, 0)
  const moving = day.totals['A->B'] + day.totals['B->B'] + day.totals['B->A'] + day.totals['A->A']

  return (
    <>
      <section className={styles.summary}>
        {/* Share of the day per type: one stacked bar, legend below with the durations. */}
        <div className={styles.bar} role="img" aria-label="Time per movement type">
          {KIND_ORDER.filter((k) => day.totals[k] > 0).map((k) => (
            <span
              key={k}
              className={k === 'gap' ? styles.gapFill : ''}
              style={{ flexGrow: day.totals[k], '--c': kindColor(k, theme) } as CSSProperties}
              title={`${KIND_LABEL[k]}: ${duration(day.totals[k])}`}
            />
          ))}
        </div>
        <div className={styles.legend}>
          {KIND_ORDER.filter((k) => day.totals[k] > 0).map((k) => (
            <span key={k}>
              <Chip kind={k} theme={theme} /> {KIND_LABEL[k]} <b>{duration(day.totals[k])}</b>
            </span>
          ))}
          <span className={styles.muted}>
            · moving {duration(moving)}, {km(travelled)}
          </span>
          <span className={open ? styles.openShare : styles.muted} title={open ? `${open} row(s) not accounted for: put them in a block (select, then +) and tag or note it, or tag the place` : 'Every row is in a tagged or noted block, or at a tagged place'}>
            · <b>{share}%</b> accounted for
          </span>
          {day.homebaseOverride && (
            <button className={styles.link} onClick={() => setHomebase(null)} title="Use the place slept at as the homebase again">
              reset homebase
            </button>
          )}
        </div>
      </section>

      <MapView day={day} theme={theme} name={name} hovered={hovered} selected={selected} onHover={onHover} onSelect={onSelect} />

      {sel && (
        <div className={styles.selBar}>
          <span className={styles.muted}>
            {clock(day.segments[lo]!.start)}–{clock(day.segments[hi]!.end)} · {duration(day.segments[hi]!.end - day.segments[lo]!.start)}
          </span>
          {selTrip ? (
            <>
              <TagCell always kind="trip" id={selTrip.id} tags={selTrip.tags} area={selTrip.area} onChanged={onChange} />
              <input
                key={`${selTrip.id}|${selTrip.note}`}
                className={styles.noteInput}
                defaultValue={selTrip.note}
                placeholder="What was it for?"
                aria-label="Note"
                onBlur={(e) => void setNote(selTrip, e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              />
              <label className={styles.through} title="A block can run over several days (a journey, a stay away): pick the last day it takes in, and it is tagged once for all of them">
                through
                <DateInput key={selTrip.end} defaultValue={dayOf(selTrip.end - 1)} min={dayOf(selTrip.start)} onChange={(e) => e.target.value && e.target.value !== dayOf(selTrip.end - 1) && void through(selTrip, e.target.value)} />
              </label>
              <button onClick={() => removeTrip(selTrip.id)} title="Ungroup these rows (the tags and the note go with the block)">
                remove block
              </button>
            </>
          ) : (
            <button onClick={addTrip} title="Group the selected rows into a block, to tag it or note what it was for">
              + block
            </button>
          )}
          {one && one.end - one.start > 120_000 && (
            <span className={styles.through} title="Cut this row in two at a time of day, so each part can go in a block of its own">
              <input type="time" value={splitTime} onChange={(e) => setSplitTime(e.target.value)} aria-label="Time to cut the row at" />
              <button onClick={split}>split</button>
            </span>
          )}
          {joinable && (
            <button onClick={join} title="Make one row again of the rows cut in two by hand">
              join
            </button>
          )}
          <span className={styles.spacer} />
          <select
            value=""
            aria-label="Correct the selected rows"
            title="What the selected rows really were, when the GPS got it wrong or had no signal"
            onChange={(e) => {
              const v = e.target.value
              if (v === 'move' || v === 'gap') void correct(v)
              else if (v) void correct('stay', v)
            }}
          >
            <option value="">This was really…</option>
            <optgroup label="A stay at">
              {(all?.places ?? []).slice(0, 60).map((p) => (
                <option key={p.id} value={p.id}>
                  {placeLabel(p)}
                </option>
              ))}
            </optgroup>
            <option value="move">Travelling</option>
            <option value="gap">Unknown (no data)</option>
          </select>
          {day.segments.slice(lo, hi + 1).some((s) => s.corrected) && (
            <button onClick={uncorrect} title="Back to what the GPS said">
              remove correction
            </button>
          )}
        </div>
      )}

      <table className={styles.table}>
        <thead>
          <tr>
            <th className={styles.tripCol} />
            <th>Type</th>
            <th>Time</th>
            <th>Duration</th>
            <th>Where</th>
            <th>For</th>
          </tr>
        </thead>
        <tbody>
          {day.segments.map((s, i) => (
            <tr
              key={i}
              className={[i === hovered && styles.hovered, i >= lo && i <= hi && styles.selected, s.kind === 'gap' && styles.gapRow].filter(Boolean).join(' ')}
              onMouseEnter={() => setHovered(i)}
              onMouseLeave={() => setHovered(null)}
              // Shift would select the table's text.
              onMouseDown={(e) => e.shiftKey && e.preventDefault()}
              onClick={(e) => click(i, e.shiftKey)}
            >
              <td className={styles.tripCol}>
                {tripOf[i] && (
                  <span
                    className={[styles.trip, tripOf[i - 1] !== tripOf[i] && styles.tripStart, tripOf[i + 1] !== tripOf[i] && styles.tripEnd, (tripOf[i] === selTrip || tripOf[i] === hoveredTrip) && styles.tripOn]
                      .filter(Boolean)
                      .join(' ')}
                    style={{ '--c': tripColor(tripOf[i]!) } as CSSProperties}
                    title={`${tripTitle(tripOf[i]!)}${tripOf[i]!.tags.length ? ` · ${tripOf[i]!.tags.join(', ')}` : ''} (click to select)`}
                    onMouseEnter={() => setHoveredTrip(tripOf[i])}
                    onMouseLeave={() => setHoveredTrip(null)}
                    onClick={(e) => {
                      e.stopPropagation()
                      const t = tripOf[i]
                      setSel(t === selTrip ? null : { anchor: tripOf.indexOf(t), focus: tripOf.lastIndexOf(t) })
                    }}
                  />
                )}
                {i === lo && selTrip ? (
                  <button className={styles.tripButton} onClick={(e) => (e.stopPropagation(), removeTrip(selTrip.id))} title="Remove this trip" aria-label="Remove trip">
                    ×
                  </button>
                ) : (
                  i === lo &&
                  !tripOf[i] && (
                    <button className={styles.tripButton} onClick={(e) => (e.stopPropagation(), addTrip())} title="Make a block of the selected row(s), to tag it or note what it was for" aria-label="Add block">
                      +
                    </button>
                  )
                )}
              </td>
              <td>
                <Chip kind={s.kind} theme={theme} /> {KIND_CODE[s.kind]}
                {s.corrected && (
                  <span className={styles.muted} title="Set by hand, not read from the GPS">
                    {' '}
                    ✎
                  </span>
                )}
              </td>
              <td className={styles.time}>
                {clock(s.start)}–{clock(s.end)}
              </td>
              <td className={styles.time}>{duration(s.end - s.start)}</td>
              <td>
                {isStay(s.kind) && s.placeId ? (
                  <>
                    {renaming === i ? (
                      <input
                        className={styles.placeInput}
                        autoFocus
                        defaultValue={name(s.placeId)}
                        aria-label="Place name"
                        onFocus={(e) => e.target.select()}
                        onClick={(e) => e.stopPropagation()}
                        onBlur={(e) => rename(s.placeId!, e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') e.currentTarget.blur()
                          if (e.key === 'Escape') {
                            // Back to the name it had, in case leaving the field still reports a blur.
                            e.currentTarget.value = name(s.placeId)
                            setRenaming(null)
                          }
                        }}
                      />
                    ) : (
                      <button className={styles.place} onClick={(e) => (e.stopPropagation(), setRenaming(i))} title="Name this place">
                        {name(s.placeId)}
                      </button>
                    )}
                    {s.kind === 'B' && (
                      <button
                        className={`${styles.link} ${styles.rowAction}`}
                        onClick={(e) => (e.stopPropagation(), setHomebase(s.placeId))}
                        title="Use this place as the homebase for this day (e.g. a hotel)"
                      >
                        ⌂ homebase
                      </button>
                    )}
                  </>
                ) : isMove(s.kind) ? (
                  <>
                    {name(s.fromPlaceId)} → {name(s.toPlaceId)} <span className={styles.muted}>· {km(s.distanceM)}</span>
                  </>
                ) : (
                  <span className={styles.muted}>no GPS fixes</span>
                )}
              </td>
              <td className={styles.forCol} onClick={(e) => e.stopPropagation()}>
                {tripOf[i] ? (
                  tripOf[i - 1] !== tripOf[i] ? (
                    <>
                      <TagCell kind="trip" id={tripOf[i]!.id} tags={tripOf[i]!.tags} area={tripOf[i]!.area} onChanged={onChange} always />
                      {tripOf[i]!.note && <span className={styles.note}>{tripOf[i]!.note}</span>}
                    </>
                  ) : (
                    <span className={styles.muted}>″</span>
                  )
                ) : isStay(s.kind) && s.placeId ? (
                  <span title="Tag the place: every stay here is then accounted for">
                    <TagCell kind="place" id={s.placeId} tags={placeOf(s.placeId)?.tags ?? []} area={placeOf(s.placeId)?.area ?? null} onChanged={onChange} />
                  </span>
                ) : null}
                {!s.accounted && (
                  <span className={styles.openMark} title="Not accounted for: select the row and press + to make a block of it, then tag it or note what it was for">
                    ?
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}

/** The trip a moment falls in. */
function tripAt(trips: GpsTripDTO[], t: number): GpsTripDTO | null {
  return trips.find((trip) => t >= trip.start && t <= trip.end) ?? null
}

function CogIcon() {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  )
}

function Chip({ kind, theme }: { kind: GpsKind; theme: Theme }) {
  // Stays are dots, movements dashes: the same shapes as on the map.
  return <i className={`${styles.chip} ${isStay(kind) ? styles.dot : kind === 'gap' ? styles.gapChip : ''}`} style={{ '--c': kindColor(kind, theme) } as CSSProperties} />
}
