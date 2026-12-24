import { Fragment, useMemo, useState, type ReactNode } from 'react'
import { formatJournalDate, shiftDate, toIsoDate, today } from '../../../shared/dates.ts'
import { SOURCE_LABEL, type AiChatDTO, type ChatSource, type ImportReport } from '../../../shared/types.ts'
import { api, unwrap } from '../../api.ts'
import { useDebounced, useFetch } from '../../hooks/useFetch.ts'
import { useRevision } from '../../state/bus.ts'
import { openDay, useDay } from '../../state/day.ts'
import { persistedStore, useStore } from '../../state/store.ts'
import { inform, notify } from '../../state/ui.ts'
import type { ItemKind } from '../../../shared/taxonomy.ts'
import { BulkTags, SelectAll, SelectCell, useSelection } from '../Taxonomy/Selection.tsx'
import { DateInput } from '../DatePicker/DateInput.tsx'
import { TagCell } from '../Taxonomy/Taxonomy.tsx'
import tab from '../Tab/Tab.module.css'
import { useFileDrop } from '../Tab/useFileDrop.ts'
import styles from './Digital.module.css'

// The Digital activity tab: what happened on screen, by day. Chrome history (timestamp, title, url) read from Chrome's
// own History files; YouTube videos watched (timestamp, channel, title, url), from those visits and Takeout's watch
// history; AI chats (timestamp, AI/model, title and every prompt; the title and each prompt open the chat in its app,
// Claude Desktop or Antigravity, and a transcript link opens it in ai-lib, at ai.localhost). Chrome and AI scan in the
// background every 15 minutes; Scan does it now. Each row can be tagged (rules in Settings → Tags tag what comes in).

type View = 'chrome' | 'youtube' | 'ai'

const viewStore = persistedStore<{ view: View; prompts: boolean }>('digital.v1', { view: 'chrome', prompts: true }, (s) => {
  const o = s as { view?: string; prompts?: boolean } | null
  const v = o?.view
  return { view: v === 'youtube' || v === 'ai' ? v : 'chrome', prompts: o?.prompts !== false }
})

/** Opens the tab on one of its lists and a day (a click on a Dashboard heatmap). */
export function openDigital(view: View, date: string) {
  viewStore.set((s) => ({ ...s, view }))
  openDay(date, 'digital')
}

const clock = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
const midnight = (date: string) => new Date(date + 'T00:00:00').getTime()

export function Digital() {
  const view = useStore(viewStore, (s) => s.view)
  const showPrompts = useStore(viewStore, (s) => s.prompts)
  // The day shared with the other day tabs, so a day picked on the Dashboard (or in Activity) is the one shown.
  const [day, setDay] = useDay()
  const [span, setSpan] = useState<1 | 7 | 30>(1)
  const [q, setQ] = useState('')
  const query = useDebounced(q, 250)
  const [bump, setBump] = useState(0)
  const [scanning, setScanning] = useState(false)
  const from = midnight(shiftDate(day, 1 - span))
  const to = midnight(shiftDate(day, 1))
  const range = { from: String(from), to: String(to), ...(query ? { q: query } : {}) }
  const reload = () => setBump((n) => n + 1)

  const scan = async () => {
    setScanning(true)
    try {
      if (view === 'ai') inform(reportText(await unwrap(api.digital.ai.scan.$post()).then((r) => r.report)))
      else {
        const r = await unwrap(api.digital.scan.$post())
        inform(`${r.chrome.added} new visit(s)${r.channels ? `, ${r.channels} channel(s) looked up` : ''}${r.chrome.errors.length ? ` · ${r.chrome.errors[0]}` : ''}`)
      }
      reload()
    } catch (err) {
      notify((err as Error).message)
    } finally {
      setScanning(false)
    }
  }
  const upload = async (files: File[]) => {
    for (const file of files)
      try {
        if (view === 'ai') inform(reportText((await unwrap(api.digital.ai.import.$post({ form: { file } }))).report))
        else inform(`${file.name}: ${(await unwrap(api.digital.youtube.import.$post({ form: { file } }))).added} watch(es) added`)
      } catch (err) {
        notify((err as Error).message)
      }
    reload()
  }
  const drop = useFileDrop(upload)

  return (
    <div className={tab.frame} {...drop.props}>
      <header className={tab.header}>
        <h2>Digital activity</h2>
        <div className={tab.row}>
          {(['chrome', 'youtube', 'ai'] as const).map((v) => (
            <button key={v} className={view === v ? tab.on : ''} onClick={() => viewStore.set((s) => ({ ...s, view: v }))}>
              {v === 'chrome' ? 'Chrome' : v === 'youtube' ? 'YouTube' : 'AI'}
            </button>
          ))}
        </div>
        <div className={tab.row}>
          <button onClick={() => setDay(shiftDate(day, -span))} aria-label="Earlier">
            ‹
          </button>
          <DateInput value={day} max={today()} onChange={(e) => e.target.value && setDay(e.target.value)} className={styles.date} />
          <button onClick={() => setDay(shiftDate(day, span))} disabled={day >= today()} aria-label="Later">
            ›
          </button>
          <button className={span === 7 ? tab.on : ''} onClick={() => setSpan(span === 7 ? 1 : 7)} title="The 7 days up to this day">
            week
          </button>
          <button className={span === 30 ? tab.on : ''} onClick={() => setSpan(span === 30 ? 1 : 30)} title="The 30 days up to this day">
            month
          </button>
        </div>
        {view === 'ai' && (
          <button className={showPrompts ? tab.on : ''} onClick={() => viewStore.set((s) => ({ ...s, prompts: !s.prompts }))} title="Each chat's prompts under it">
            prompts
          </button>
        )}
        <span className={tab.spacer} />
        <input className={styles.search} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" />
        <button onClick={scan} disabled={scanning}>
          {scanning ? 'Scanning…' : 'Scan'}
        </button>
      </header>
      <div className={tab.body}>
        {view !== 'chrome' && (
          <div className={`${tab.drop} ${drop.over ? tab.dropping : ''}`}>
            {view === 'youtube' ? (
              <>
                Drop a Google Takeout zip (YouTube → history, <b>JSON</b> format) or its <code>watch-history.json</code> here for channels and watches from other devices.
              </>
            ) : (
              <>
                Drop a Claude data export, a Gemini Takeout or a Claude Code <code>.jsonl</code> here. <AiSources />
              </>
            )}
          </div>
        )}
        {view !== 'ai' && <Top view={view} from={range.from} to={range.to} bump={bump} picked={q} onPick={(name) => setQ(q === name ? '' : name)} />}
        {view === 'chrome' && <ChromeTable range={range} bump={bump} />}
        {view === 'youtube' && <YoutubeTable range={range} bump={bump} />}
        {view === 'ai' && <AiTable range={range} bump={bump} prompts={showPrompts} />}
      </div>
    </div>
  )
}

function reportText(r: ImportReport): string {
  const parts = Object.entries(r).map(([s, c]) => `${SOURCE_LABEL[s as ChatSource]}: ${c.created} new, ${c.updated} updated${c.errors.length ? `, ${c.errors.length} error(s)` : ''}`)
  return parts.join(' · ') || 'No chats found'
}

type Range = { from: string; to: string; q?: string }

/** Where the range's time went: the sites visited or channels watched most, with how often. A click lists only that one. */
function Top({ view, from, to, bump, picked, onPick }: { view: 'chrome' | 'youtube'; from: string; to: string; bump: number; picked: string; onPick: (name: string) => void }) {
  const rev = useRevision()
  const [all, setAll] = useState(false)
  const { data } = useFetch(`top|${view}|${from}|${to}|${bump}|${rev}`, (signal) =>
    unwrap(view === 'chrome' ? api.digital.chrome.sites.$get({ query: { from, to } }, { init: { signal } }) : api.digital.youtube.channels.$get({ query: { from, to } }, { init: { signal } })),
  )
  if (!data?.top.length) return null
  const max = data.top[0]!.count
  const list = all ? data.top : data.top.slice(0, 12)
  return (
    <div className={styles.top}>
      {list.map((t) => (
        <button key={t.name} className={picked === t.name ? styles.picked : ''} aria-pressed={picked === t.name} onClick={() => onPick(t.name)} title={`${t.count} ${view === 'chrome' ? 'visit(s)' : 'video(s)'}: click to list only ${t.name}`}>
          <span className={styles.fill} style={{ width: `${(t.count / max) * 100}%` }} />
          {/* Every site would start with it. */}
          <span className={styles.name}>{t.name.replace(/^www\./, '')}</span>
          <b>{t.count.toLocaleString()}</b>
        </button>
      ))}
      {data.top.length > 12 && (
        <button className={styles.moreTop} onClick={() => setAll(!all)}>
          {all ? 'fewer' : `+${data.top.length - 12} more`}
        </button>
      )}
    </div>
  )
}

/** Rows grouped under day headings, newest first. */
function ByDay<T extends { at: number; id: string | number }>({ kind, rows, cols, render, empty, more }: { kind: ItemKind; rows: T[] | undefined; cols: string[]; render: (r: T, pick: ReactNode) => ReactNode; empty: string; more?: boolean }) {
  // Rows can be picked, to tag several at once.
  const shown = useMemo(() => (rows ?? []).map((r) => r.id), [rows])
  const sel = useSelection(shown)
  if (!rows) return <p className={tab.empty}>Loading…</p>
  if (!rows.length) return <p className={tab.empty}>{empty}</p>
  const days = new Map<string, T[]>()
  for (const r of rows) {
    const d = toIsoDate(new Date(r.at))
    days.set(d, [...(days.get(d) ?? []), r])
  }
  return (
    <>
    {more && <p className={tab.muted}>Only the newest {rows.length.toLocaleString()} are listed: pick a single day, or search, to see the rest.</p>}
    <BulkTags kind={kind} sel={sel} />
    <table className={tab.table}>
      <thead>
        <tr>
          <SelectAll sel={sel} />
          {cols.map((c) => (
            <th key={c}>{c}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {[...days].map(([d, list]) => (
          <Fragment key={d}>
            <tr className={tab.dayHead}>
              <td colSpan={cols.length + 1}>
                {formatJournalDate(d)} <span className={tab.muted}>· {list.length}</span>
              </td>
            </tr>
            {list.map((r) => render(r, <SelectCell sel={sel} id={r.id} />))}
          </Fragment>
        ))}
      </tbody>
    </table>
    </>
  )
}

const host = (url: string) => {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

function ChromeTable({ range, bump }: { range: Range; bump: number }) {
  const rev = useRevision()
  const { data, error } = useFetch(`visits|${JSON.stringify(range)}|${bump}|${rev}`, (signal) => unwrap(api.digital.chrome.visits.$get({ query: range }, { init: { signal } })))
  const profiles = useFetch('chrome-profiles', (signal) => unwrap(api.digital.chrome.profiles.$get({}, { init: { signal } })))
  return (
    <>
      {error && <p className={tab.error}>{error.message}</p>}
      {profiles.data && !profiles.data.profiles.length && <p className={tab.error}>No Chrome profiles found on this machine (Chrome’s History files are read from each Windows and Linux home).</p>}
      <ByDay
        kind="web"
        rows={data?.visits}
        more={data?.more}
        cols={['Time', 'Title', 'Url', 'Tags']}
        empty="No pages visited in this range."
        render={(v, pick) => (
          <tr key={v.id}>
            {pick}
            <td className={tab.time}>{clock(v.at)}</td>
            <td className={tab.clip} title={v.title}>
              {v.title}
            </td>
            <td className={styles.url}>
              <a className={tab.link} href={v.url} target="_blank" rel="noreferrer" title={v.url}>
                {host(v.url)}
              </a>
            </td>
            <td>
              <TagCell kind="web" id={v.id} tags={v.tags} area={v.area} />
            </td>
          </tr>
        )}
      />
    </>
  )
}

function YoutubeTable({ range, bump }: { range: Range; bump: number }) {
  const rev = useRevision()
  const { data, error } = useFetch(`watches|${JSON.stringify(range)}|${bump}|${rev}`, (signal) => unwrap(api.digital.youtube.watches.$get({ query: range }, { init: { signal } })))
  return (
    <>
      {error && <p className={tab.error}>{error.message}</p>}
      <ByDay
        kind="youtube"
        rows={data?.watches}
        more={data?.more}
        cols={['Time', 'Channel', 'Video', 'Url', 'Tags']}
        empty="No YouTube videos watched in this range."
        render={(w, pick) => (
          <tr key={w.id}>
            {pick}
            <td className={tab.time}>{clock(w.at)}</td>
            <td className={styles.channel}>{w.channel ?? <span className={tab.muted}>…</span>}</td>
            <td className={tab.clip} title={w.title}>
              {w.title}
            </td>
            <td className={styles.url}>
              <a className={tab.link} href={w.url} target="_blank" rel="noreferrer">
                {w.videoId}
              </a>
            </td>
            <td>
              <TagCell kind="youtube" id={w.id} tags={w.tags} area={w.area} />
            </td>
          </tr>
        )}
      />
    </>
  )
}

const appName = (c: AiChatDTO) => (c.source === 'gemini-code' ? 'Antigravity' : 'Claude Desktop')

/** Opens the chat in its app when it has a link there; plain text otherwise. */
function OpenInApp({ chat, className, children }: { chat: AiChatDTO; className: string; children: ReactNode }) {
  return chat.appUrl ? (
    <a className={`${className} ${styles.open}`} href={chat.appUrl} title={`Open in ${appName(chat)}`}>
      {children}
    </a>
  ) : (
    <span className={className}>{children}</span>
  )
}

function AiTable({ range, bump, prompts }: { range: Range; bump: number; prompts: boolean }) {
  const rev = useRevision()
  const { data, error } = useFetch(`ai-chats|${JSON.stringify(range)}|${bump}|${rev}`, (signal) => unwrap(api.digital.ai.chats.$get({ query: range }, { init: { signal } })))
  const rows = data?.chats.map((c) => ({ ...c, at: c.startedAt }))
  return (
    <>
      {error && <p className={tab.error}>{error.message}</p>}
      <ByDay
        kind="ai"
        rows={rows}
        more={data?.more}
        cols={['Time', 'AI / model', 'Title', 'Url', 'Tags']}
        empty="No AI chats in this range."
        render={(c, pick) => (
          <Fragment key={c.id}>
            <tr className={prompts && c.prompts.length ? styles.chatHead : ''}>
              {pick}
              <td className={tab.time}>{clock(c.startedAt)}</td>
              <td className={styles.channel}>
                {SOURCE_LABEL[c.source]}
                {c.model && <span className={tab.muted}> · {c.model}</span>}
              </td>
              <td className={tab.clip} title={`${c.title} (${c.turns} prompt${c.turns === 1 ? '' : 's'})`}>
                <OpenInApp chat={c} className={styles.title}>
                  {c.title}
                </OpenInApp>
              </td>
              <td className={styles.url}>
                <a className={tab.link} href={c.aiLibUrl} title="Open the transcript in ai-lib (ai.localhost)">
                  transcript
                </a>
                {c.url && (
                  <>
                    {' · '}
                    <a className={tab.link} href={c.url} target="_blank" rel="noreferrer">
                      claude.ai
                    </a>
                  </>
                )}
              </td>
              <td>
                <TagCell kind="ai" id={c.id} tags={c.tags} area={c.area} />
              </td>
            </tr>
            {prompts &&
              c.prompts.map((p, i) => (
                <tr key={i} className={styles.prompt}>
                  <td />
                  <td className={`${tab.time} ${styles.promptTime}`}>{promptClock(p.at, c.startedAt)}</td>
                  <td />
                  <td colSpan={3} className={tab.clip} title={p.text}>
                    <OpenInApp chat={c} className={styles.promptText}>
                      {p.text || <span className={tab.muted}>(empty)</span>}
                    </OpenInApp>
                  </td>
                </tr>
              ))}
          </Fragment>
        )}
      />
    </>
  )
}

/** A prompt's time, with its day too when it was sent on a later day than the chat started. */
function promptClock(at: number, startedAt: number) {
  const day = toIsoDate(new Date(at))
  return day === toIsoDate(new Date(startedAt)) ? clock(at) : `${new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${clock(at)}`
}

/** Where chats come from, and claude.ai's live sync (desktop app). */
function AiSources() {
  const [bump, setBump] = useState(0)
  const { data } = useFetch(`ai-sources|${bump}`, (signal) => unwrap(api.digital.ai.sources.$get({}, { init: { signal } })))
  const claude = data?.sources.find((s) => s.source === 'claude-chat')
  const desktop = window.desktop
  if (!desktop || !claude || claude.connected === undefined) return null
  return claude.connected ? (
    <span>
      claude.ai is connected.{' '}
      <button className={styles.inline} onClick={() => void desktop.disconnectClaude().then(() => setBump((n) => n + 1))}>
        Disconnect
      </button>
    </span>
  ) : (
    <button className={styles.inline} onClick={() => void desktop.connectClaude().then(() => setBump((n) => n + 1))}>
      Connect claude.ai for live sync
    </button>
  )
}
