import { useMemo, useState, type CSSProperties } from 'react'
import { formatJournalDate, today } from '../../../shared/dates.ts'
import type { GpsPlaceInfo } from '../../../shared/types.ts'
import { api, unwrap } from '../../api.ts'
import { useFetch } from '../../hooks/useFetch.ts'
import { notify } from '../../state/ui.ts'
import { Modal } from '../Modal/Modal.tsx'
import { TagCell } from '../Taxonomy/Taxonomy.tsx'
import { duration } from './kinds.ts'
import styles from './Map.module.css'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const pad = (n: number) => String(n).padStart(2, '0')

/** A year, a row per month and a cell per day: how much of each day with GPS is accounted for. Click a day to open it. */
export function AccountedYear({ date, goTo, stamp }: { date: string; goTo: (date: string) => void; stamp: string }) {
  const [year, setYear] = useState(Number(date.slice(0, 4)))
  const { data } = useFetch(`gps-accounted|${year}|${stamp}`, (signal) => unwrap(api.gps.accounted.$get({ query: { from: `${year}-01-01`, to: `${year}-12-31` } }, { init: { signal } })))
  const byDate = useMemo(() => new Map((data?.days ?? []).map((d) => [d.date, d])), [data])
  const days = data?.days ?? []
  const done = days.filter((d) => d.accountedMs >= d.totalMs).length
  const total = days.reduce((n, d) => n + d.totalMs, 0)
  const accounted = days.reduce((n, d) => n + d.accountedMs, 0)
  const now = today()
  return (
    <section className={styles.year}>
      <div className={styles.yearHead}>
        <button onClick={() => setYear(year - 1)} aria-label="Previous year">
          ‹
        </button>
        <b>{year}</b>
        <button onClick={() => setYear(year + 1)} aria-label="Next year">
          ›
        </button>
        <span className={styles.muted}>
          {data ? (days.length ? `${days.length} days with GPS · ${done} fully accounted for · ${Math.floor((accounted / Math.max(1, total)) * 100)}% of the time` : 'No GPS this year') : 'Loading…'}
        </span>
        <span className={styles.yearKey}>
          <i style={{ '--share': 0 } as CSSProperties} /> nothing <i style={{ '--share': 0.5 } as CSSProperties} /> half <i style={{ '--share': 1 } as CSSProperties} /> all
        </span>
      </div>
      <div className={styles.yearGrid}>
        {MONTHS.map((m, mi) => (
          <div key={m} className={styles.yearRow}>
            <span className={styles.yearMonth}>{m}</span>
            {Array.from({ length: new Date(year, mi + 1, 0).getDate() }, (_, di) => {
              const d = `${year}-${pad(mi + 1)}-${pad(di + 1)}`
              const info = byDate.get(d)
              const share = info ? info.accountedMs / Math.max(1, info.totalMs) : null
              return (
                <button
                  key={d}
                  className={[styles.yearDay, share === null && styles.yearNone, d === date && styles.yearOn, d === now && styles.yearToday].filter(Boolean).join(' ')}
                  style={share === null ? undefined : ({ '--share': share } as CSSProperties)}
                  disabled={share === null}
                  onClick={() => goTo(d)}
                  title={`${formatJournalDate(d)}: ${info ? `${Math.floor(share! * 100)}% accounted for${info.accountedMs < info.totalMs ? ` (${duration(info.totalMs - info.accountedMs)} open)` : ''}` : 'no GPS'}`}
                  aria-label={formatJournalDate(d)}
                />
              )
            })}
          </div>
        ))}
      </div>
    </section>
  )
}

/** Every place: its name, what time there is for (its tags), how much it was visited; merge two that are one, remove one never stayed at. */
export function Places({ onClose, onChanged, goTo }: { onClose: () => void; onChanged: () => void; goTo: (date: string) => void }) {
  const [bump, setBump] = useState(0)
  const [q, setQ] = useState('')
  const { data, error } = useFetch(`gps-places-all|${bump}`, (signal) => unwrap(api.gps.places.$get({}, { init: { signal } })))
  const done = () => {
    setBump((b) => b + 1)
    onChanged()
  }
  const fail = (err: Error) => notify(err.message)
  const label = (p: GpsPlaceInfo) => p.name ?? `${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}`
  const places = (data?.places ?? []).filter((p) => !q.trim() || [label(p), ...p.tags].some((v) => v.toLowerCase().includes(q.trim().toLowerCase())))
  const rename = (p: GpsPlaceInfo, name: string) => name.trim() !== (p.name ?? '') && unwrap(api.gps.places[':id'].$patch({ param: { id: p.id }, json: { name: name.trim() || null } })).then(done, fail)
  return (
    <Modal title="Places" onClose={onClose}>
      <div className={styles.places}>
        <p className={styles.muted}>
          A place is where you stayed within 120 m for five minutes or more. Tag a place (home, the office, the gym) and every stay there is accounted for without more ado. Two places that are one (either side of a
          building) can be merged.
        </p>
        <input className={styles.placesSearch} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a place" aria-label="Find a place" />
        {error && <p className={styles.empty}>{error.message}</p>}
        <table className={styles.placesTable}>
          <thead>
            <tr>
              <th>Name</th>
              <th>For</th>
              <th>Days</th>
              <th>Time</th>
              <th>Last</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {places.map((p) => (
              <tr key={p.id}>
                <td>
                  <input
                    key={p.name ?? ''}
                    className={styles.placeName}
                    defaultValue={p.name ?? ''}
                    placeholder={label(p)}
                    aria-label="Place name"
                    onBlur={(e) => void rename(p, e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                  />
                </td>
                <td>
                  <TagCell kind="place" id={p.id} tags={p.tags} area={p.area} onChanged={done} always />
                </td>
                <td className={styles.time}>{p.days}</td>
                <td className={styles.time}>{p.stayedMs ? duration(p.stayedMs) : '—'}</td>
                <td>
                  {p.lastDate ? (
                    <button className={styles.link} onClick={() => (goTo(p.lastDate!), onClose())} title="Open the last day here">
                      {p.lastDate}
                    </button>
                  ) : (
                    '—'
                  )}
                </td>
                <td>
                  <select
                    value=""
                    aria-label={`Merge ${label(p)} into another place`}
                    onChange={(e) => e.target.value && unwrap(api.gps.places[':id'].merge.$post({ param: { id: p.id }, json: { into: e.target.value } })).then(done, fail)}
                  >
                    <option value="">merge into…</option>
                    {(data?.places ?? [])
                      .filter((o) => o.id !== p.id)
                      .slice(0, 80)
                      .map((o) => (
                        <option key={o.id} value={o.id}>
                          {label(o)}
                        </option>
                      ))}
                  </select>
                  {!p.days && (
                    <button className={styles.link} onClick={() => unwrap(api.gps.places[':id'].$delete({ param: { id: p.id } })).then(done, fail)} title="Nothing was ever at this place">
                      remove
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {data && !places.length && <p className={styles.empty}>No places{q ? ' match' : ' yet'}.</p>}
      </div>
    </Modal>
  )
}
