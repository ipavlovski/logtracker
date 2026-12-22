import { useState } from 'react'
import { formatJournalDate, toIsoDate } from '../../../../shared/dates.ts'
import { KIND_LABELS, type ItemKind, type TaggedItemDTO } from '../../../../shared/taxonomy.ts'
import { api, unwrap } from '../../../api.ts'
import { useFetch } from '../../../hooks/useFetch.ts'
import { openDay } from '../../../state/day.ts'
import { openTab, type TabId } from '../../../state/ui.ts'
import { useRevision } from '../../state/bus.ts'
import styles from './Tags.module.css'

// Under a tag's entries: what the other tabs hold under the same tag (tasks, events, transactions, messages, visits,
// videos, AI chats, trips, checklists, computer time). A row opens its tab, on its day where the tab goes by day.

const TAB: Record<ItemKind, TabId> = {
  task: 'tasks',
  note: 'dashboard',
  checklist: 'dashboard',
  event: 'calendar',
  transaction: 'finance',
  message: 'comms',
  web: 'digital',
  youtube: 'digital',
  ai: 'digital',
  trip: 'map',
  place: 'map',
  board: 'images',
  activity: 'activity',
}
/** Tabs that show one day, picked with the app's day (state/day.ts). */
const BY_DAY = new Set<TabId>(['digital', 'map', 'activity'])

const SHOWN = 8

export function Elsewhere({ tag, sub }: { tag: string; sub: boolean }) {
  const rev = useRevision()
  const { data } = useFetch(`elsewhere|${tag}|${sub}|${rev}`, (signal) => unwrap(api.taxonomy.items.$get({ query: { tag, sub: sub ? '1' : '0' } }, { init: { signal } })))
  const [all, setAll] = useState<ItemKind | null>(null)
  const kinds = Object.keys(data?.counts ?? {}) as ItemKind[]
  if (!data || !kinds.length) return null

  const open = (i: Pick<TaggedItemDTO, 'kind' | 'at'>) => {
    const tab = TAB[i.kind]
    if (i.at != null && BY_DAY.has(tab)) openDay(toIsoDate(new Date(i.at)), tab)
    else openTab(tab)
  }

  return (
    <section className={styles.elsewhere} aria-label="In the other tabs">
      <h3>In the other tabs</h3>
      {kinds.map((kind) => {
        const items = data.items.filter((i) => i.kind === kind)
        const count = data.counts[kind]!
        const list = all === kind ? items : items.slice(0, SHOWN)
        return (
          <div key={kind} className={styles.elsewhereKind}>
            <h4>
              <button onClick={() => open({ kind, at: items[0]?.at ?? null })} title={`Open ${KIND_LABELS[kind]}`}>
                {KIND_LABELS[kind]}
              </button>{' '}
              <span className={styles.muted}>{kind === 'activity' ? `${Math.round((count * 5) / 6) / 10} h tagged` : count}</span>
            </h4>
            <ul>
              {list.map((i) => (
                <li key={i.id}>
                  <button onClick={() => open(i)} title={i.tags.join(', ')}>
                    <time>{i.at != null ? formatJournalDate(toIsoDate(new Date(i.at))) : ''}</time>
                    <span>{i.title || '(untitled)'}</span>
                  </button>
                </li>
              ))}
            </ul>
            {items.length > SHOWN && all !== kind && (
              <button className={styles.elsewhereMore} onClick={() => setAll(kind)}>
                {count - SHOWN} more…
              </button>
            )}
          </div>
        )
      })}
    </section>
  )
}
