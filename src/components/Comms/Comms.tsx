import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { formatJournalDate, toIsoDate } from '../../../shared/dates.ts'
import { CHANNELS, type Channel, type MessageDTO } from '../../../shared/types.ts'
import { api, unwrap } from '../../api.ts'
import { useDebounced, useFetch } from '../../hooks/useFetch.ts'
import { inform, notify } from '../../state/ui.ts'
import { BulkTags, SelectAll, SelectCell, useSelection } from '../Taxonomy/Selection.tsx'
import { DateInput } from '../DatePicker/DateInput.tsx'
import { TagCell, TagsField } from '../Taxonomy/Taxonomy.tsx'
import { Modal } from '../Modal/Modal.tsx'
import tab from '../Tab/Tab.module.css'
import { useFileDrop } from '../Tab/useFileDrop.ts'
import styles from './Comms.module.css'

// The Communications tab: emails written, texts sent and calls made (and, toggled on, what came in), by day. Filled by
// importing backups and exports (SMS Backup & Restore XML, WhatsApp "Export chat" .txt, an mbox of mail) and by
// logging a call or message by hand. Who "you" are (your WhatsApp name, your addresses) is set under "me". Each message
// can be tagged. Click a name for the whole exchange with that person, as a conversation; "people" lists who the range's
// messages were with, and merges the names, numbers and addresses that are one person into a contact: the list then
// counts them as one, a conversation shows them all, and a search finds them by the contact's name.

const CHANNEL_LABEL: Record<Channel, string> = { email: 'Email', sms: 'SMS', call: 'Call', whatsapp: 'WhatsApp' }
const RANGES = [7, 30, 90, 365, 3650]
const PAGE = 500
const DAY_MS = 86_400_000

const clock = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
const mins = (s: number) => (s < 60 ? `${s}s` : `${Math.round(s / 60)} min`)

export function Comms() {
  const [days, setDays] = useState(30)
  const [direction, setDirection] = useState<'out' | 'in' | ''>('out')
  const [channel, setChannel] = useState<Channel | ''>('')
  const [q, setQ] = useState('')
  const query = useDebounced(q, 250)
  const [bump, setBump] = useState(0)
  // How many are asked for: grows with "Show more", back to one page when what is asked for changes.
  const [limit, setLimit] = useState(PAGE)
  const asked = `${days}|${direction}|${channel}|${query}`
  const [askedFor, setAskedFor] = useState(asked)
  if (askedFor !== asked) {
    setAskedFor(asked)
    setLimit(PAGE)
  }
  const [panel, setPanel] = useState<'log' | 'me' | 'people' | null>(null)
  // The person whose conversation is open: both directions, every channel, as far back as it goes.
  const [person, setPerson] = useState<string | null>(null)
  const to = Date.now() + DAY_MS
  const from = to - (days + 1) * DAY_MS
  const reload = () => setBump((n) => n + 1)
  const { data, error } = useFetch(`comms|${asked}|${limit}|${bump}`, (signal) =>
    unwrap(
      api.comms.messages.$get(
        { query: { from: String(Math.floor(from / DAY_MS) * DAY_MS), to: String(to), limit: String(limit), ...(direction ? { direction } : {}), ...(channel ? { channel } : {}), ...(query ? { q: query } : {}) } },
        { init: { signal } },
      ),
    ),
  )
  const upload = async (files: File[]) => {
    for (const file of files)
      try {
        const r = await unwrap(api.comms.import.$post({ form: { file } }))
        inform(`${file.name}: ${r.added} added${r.duplicates ? `, ${r.duplicates} already there` : ''}`)
      } catch (err) {
        notify((err as Error).message)
      }
    reload()
  }
  const drop = useFileDrop(upload)

  const byDay = new Map<string, MessageDTO[]>()
  for (const m of data?.messages ?? []) {
    const d = toIsoDate(new Date(m.at))
    byDay.set(d, [...(byDay.get(d) ?? []), m])
  }
  // Rows can be picked, to tag several at once.
  const shownIds = useMemo(() => (data?.messages ?? []).map((m) => m.id), [data])
  const sel = useSelection(shownIds)
  const counts = CHANNELS.map((c) => [c, data?.messages.filter((m) => m.channel === c).length ?? 0] as const)

  return (
    <div className={tab.frame} {...drop.props}>
      <header className={tab.header}>
        <h2>Communications</h2>
        <div className={tab.row}>
          {(['out', 'in', ''] as const).map((d) => (
            <button key={d} className={direction === d ? tab.on : ''} onClick={() => setDirection(d)}>
              {d === 'out' ? 'outgoing' : d === 'in' ? 'incoming' : 'both'}
            </button>
          ))}
        </div>
        <select value={channel} onChange={(e) => setChannel(e.target.value as Channel | '')} aria-label="Channel">
          <option value="">all channels</option>
          {CHANNELS.map((c) => (
            <option key={c} value={c}>
              {CHANNEL_LABEL[c]}
            </option>
          ))}
        </select>
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Range">
          {RANGES.map((d) => (
            <option key={d} value={d}>
              {d > 365 ? 'last 10 years' : `last ${d} days`}
            </option>
          ))}
        </select>
        <span className={tab.spacer} />
        <button className={panel === 'people' ? tab.on : ''} onClick={() => setPanel(panel === 'people' ? null : 'people')} title="Who the range's messages and calls were with">
          people
        </button>
        <button className={panel === 'log' ? tab.on : ''} onClick={() => setPanel(panel === 'log' ? null : 'log')}>
          + log
        </button>
        <button className={panel === 'me' ? tab.on : ''} onClick={() => setPanel(panel === 'me' ? null : 'me')} title="Your WhatsApp name and email addresses">
          me
        </button>
        <label className={styles.upload}>
          Import…
          <input type="file" multiple accept=".xml,.txt,.mbox" onChange={(e) => void upload([...(e.target.files ?? [])])} hidden />
        </label>
      </header>
      <div className={tab.body}>
        {panel === 'log' && <LogForm onDone={() => (setPanel(null), reload())} />}
        {panel === 'me' && <Identity onDone={() => setPanel(null)} />}
        {panel === 'people' && <People from={Math.floor(from / DAY_MS) * DAY_MS} to={to} bump={bump} onPick={setPerson} onChanged={reload} />}
        <div className={tab.toolbar}>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people, subjects, text…" className={styles.search} />
          <span className={tab.muted}>
            {data?.more && `newest ${data.messages.length}: `}
            {counts.filter(([, n]) => n).map(([c, n]) => `${n} ${CHANNEL_LABEL[c].toLowerCase()}`).join(' · ')}
          </span>
        </div>
        <div className={`${tab.drop} ${drop.over ? tab.dropping : ''}`}>
          Drop an SMS Backup & Restore <code>.xml</code> (texts and calls), a WhatsApp chat export <code>.txt</code> or an <code>.mbox</code> of mail here to import it.
        </div>
        {error && <p className={tab.error}>{error.message}</p>}
        {data && !data.messages.length && <p className={tab.empty}>Nothing {direction === 'out' ? 'sent' : direction === 'in' ? 'received' : 'here'} {query ? 'matches' : ''} in the last {days > 365 ? '10 years' : `${days} days`}.</p>}
        <BulkTags kind="message" sel={sel} onChanged={reload} />
        {data && data.messages.length > 0 && (
          <table className={tab.table}>
            <thead>
              <tr>
                <SelectAll sel={sel} />
                <th colSpan={6} />
              </tr>
            </thead>
            <tbody>
              {[...byDay].map(([day, list]) => (
                <Fragment key={day}>
                  <tr className={tab.dayHead}>
                    <td colSpan={7}>
                      {formatJournalDate(day)} <span className={tab.muted}>· {list.length}</span>
                    </td>
                  </tr>
                  {list.map((m) => (
                    <tr key={m.id} className={m.direction === 'out' ? tab.out : tab.in}>
                      <SelectCell sel={sel} id={m.id} />
                      <td className={tab.time}>{clock(m.at)}</td>
                      <td>
                        <span className={`${styles.channel} ${styles[m.channel]}`}>{CHANNEL_LABEL[m.channel]}</span>
                      </td>
                      <td className={styles.who}>
                        {m.direction === 'out' ? '→ ' : '← '}
                        <button className={styles.person} onClick={() => setPerson(m.counterpart)} title={m.contact ? `${m.counterpart}\nThe whole conversation` : 'The whole conversation'}>
                          {m.contact ?? m.counterpart}
                        </button>
                      </td>
                      <td className={tab.clip} title={m.snippet}>
                        {m.channel === 'call' ? `${m.subject}${m.durationS ? ` · ${mins(m.durationS)}` : ''}` : m.subject ? <b>{m.subject} </b> : null}
                        {m.channel !== 'call' && m.snippet}
                      </td>
                      <td>
                        <TagCell kind="message" id={m.id} tags={m.tags} area={m.area} onChanged={reload} />
                      </td>
                      <td>
                        <button className={styles.del} onClick={() => unwrap(api.comms.messages[':id'].$delete({ param: { id: m.id } })).then(reload)} aria-label="Delete">
                          ×
                        </button>
                      </td>
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
        {data?.more && (
          <div className={tab.toolbar}>
            <button onClick={() => setLimit((n) => n + PAGE * 2)}>Show older</button>
          </div>
        )}
      </div>
      {person && <Conversation who={person} bump={bump} onClose={() => setPerson(null)} onChanged={reload} />}
    </div>
  )
}

/**
 * Who the range's messages and calls were with, the most exchanged with first. "merge" picks the ones that are the
 * same person (a name, a number, an address) and makes them one contact.
 */
function People({ from, to, bump, onPick, onChanged }: { from: number; to: number; bump: number; onPick: (who: string) => void; onChanged: () => void }) {
  const { data, error } = useFetch(`comms-people|${from}|${bump}`, (signal) => unwrap(api.comms.people.$get({ query: { from: String(from), to: String(to) } }, { init: { signal } })))
  // Merging: the identities picked so far, and the name they will go by.
  const [picked, setPicked] = useState<string[] | null>(null)
  const [name, setName] = useState('')
  const toggle = (identity: string) => setPicked((list) => (list!.includes(identity) ? list!.filter((x) => x !== identity) : [...list!, identity]))
  const stop = () => (setPicked(null), setName(''))
  const merge = () =>
    unwrap(api.comms.contacts.$post({ json: { identities: picked!, name: name.trim() || undefined } })).then(
      (c) => (inform(`${c.identities.length} are ${c.name} now`), stop(), onChanged()),
      (err: Error) => notify(err.message),
    )
  return (
    <div className={`${tab.card} ${styles.people}`}>
      {error && <p className={tab.error}>{error.message}</p>}
      {data && !data.people.length && <span className={tab.muted}>Nobody in this range.</span>}
      {data && data.people.length > 1 && (
        <span className={styles.merge}>
          {picked ? (
            <>
              <span className={tab.muted}>Pick the ones that are one person</span>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Their name" onKeyDown={(e) => e.key === 'Enter' && picked.length > 1 && void merge()} />
              <button onClick={() => void merge()} disabled={picked.length < 2}>
                Merge {picked.length || ''}
              </button>
              <button onClick={stop}>Cancel</button>
            </>
          ) : (
            <button onClick={() => setPicked([])} title="A name, a number and an address that are one person: make them one">
              merge…
            </button>
          )}
        </span>
      )}
      {data?.people.map((p) => (
        <button
          key={p.contactId ?? `i:${p.identity}`}
          className={picked?.includes(p.identity) ? tab.on : ''}
          onClick={() => (picked ? toggle(p.identity) : onPick(p.identity))}
          title={`${p.out} sent, ${p.in} received · last ${new Date(p.last).toLocaleDateString()}${p.contactId ? ` · a contact${p.identities > 1 ? ` (${p.identities} of its names here)` : ''}` : ''}`}
        >
          {p.name} {p.contactId && <span className={styles.merged}>●</span>} <span className={tab.muted}>{p.out + p.in}</span>
        </button>
      ))}
    </div>
  )
}

/** Everything exchanged with one person, oldest first, as a conversation: yours on the right. */
function Conversation({ who, bump, onClose, onChanged }: { who: string; bump: number; onClose: () => void; onChanged: () => void }) {
  const [limit, setLimit] = useState(PAGE)
  const { data, error } = useFetch(`comms-with|${who}|${limit}|${bump}`, (signal) =>
    unwrap(api.comms.messages.$get({ query: { from: String(Date.now() - 3650 * DAY_MS), to: String(Date.now() + DAY_MS), limit: String(limit), with: who } }, { init: { signal } })),
  )
  const list = [...(data?.messages ?? [])].reverse()
  const end = useRef<HTMLDivElement>(null)
  // Opens at the latest, as a chat does.
  useEffect(() => {
    if (limit === PAGE) end.current?.scrollIntoView()
  }, [data, limit])
  let day = ''
  const contact = data?.contact ?? null
  const failed = (err: Error) => notify(err.message)
  const rename = (name: string) => contact && name.trim() && name.trim() !== contact.name && unwrap(api.comms.contacts[':id'].$patch({ param: { id: contact.id }, json: { name } })).then(onChanged, failed)
  // Taking out the one the conversation was opened with would leave it showing someone else: it closes.
  const separate = (identity: string) =>
    contact && unwrap(api.comms.contacts[':id'].separate.$post({ param: { id: contact.id }, json: { identity } })).then(() => (onChanged(), identity === who || contact.identities.length <= 2 ? onClose() : undefined), failed)
  return (
    <Modal title={contact?.name ?? who} onClose={onClose}>
      {contact && (
        <div className={styles.contact}>
          <input key={contact.name} defaultValue={contact.name} aria-label="Name" onBlur={(e) => void rename(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
          {contact.identities.map((i) => (
            <span key={i}>
              {i}
              <button onClick={() => void separate(i)} aria-label={`Take ${i} out`} title="Not this person: on its own again">
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <div className={styles.thread}>
        {error && <p className={tab.error}>{error.message}</p>}
        {data?.more && (
          <button className={styles.older} onClick={() => setLimit((n) => n + PAGE * 2)}>
            Show older
          </button>
        )}
        {data && !list.length && <p className={tab.empty}>Nothing with {who}.</p>}
        {list.map((m) => {
          const d = toIsoDate(new Date(m.at))
          const head = d !== day
          day = d
          return (
            <Fragment key={m.id}>
              {head && <div className={styles.threadDay}>{formatJournalDate(d)}</div>}
              <div className={`${styles.bubble} ${m.direction === 'out' ? styles.mine : ''}`}>
                {m.channel === 'call' ? (
                  <i>
                    Call{m.subject ? `, ${m.subject}` : ''}
                    {m.durationS ? ` · ${mins(m.durationS)}` : ''}
                  </i>
                ) : (
                  <>
                    {m.subject && <b>{m.subject}</b>}
                    <span>{m.snippet}</span>
                  </>
                )}
                <small>
                  {CHANNEL_LABEL[m.channel]} · {clock(m.at)}
                  {contact && contact.identities.length > 1 ? ` · ${m.counterpart}` : ''}
                </small>
              </div>
            </Fragment>
          )
        })}
        <div ref={end} />
      </div>
    </Modal>
  )
}

function LogForm({ onDone }: { onDone: () => void }) {
  const [channel, setChannel] = useState<Channel>('call')
  const [counterpart, setCounterpart] = useState('')
  const [subject, setSubject] = useState('')
  const [snippet, setSnippet] = useState('')
  const [minutes, setMinutes] = useState('')
  const [tags, setTags] = useState<string[]>([])
  const [at, setAt] = useState(() => {
    const d = new Date()
    return `${toIsoDate(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  })
  const save = () =>
    unwrap(
      api.comms.messages.$post({
        json: { channel, direction: 'out', counterpart, subject: channel === 'call' ? 'outgoing' : subject, snippet, at: new Date(at).getTime(), tags, ...(channel === 'call' && minutes ? { durationS: Math.round(Number(minutes) * 60) } : {}) },
      }),
    ).then(onDone, (err: Error) => notify(err.message))
  return (
    <div className={`${tab.card} ${tab.form}`}>
      <label>
        What
        <select value={channel} onChange={(e) => setChannel(e.target.value as Channel)}>
          {CHANNELS.map((c) => (
            <option key={c} value={c}>
              {CHANNEL_LABEL[c]}
            </option>
          ))}
        </select>
      </label>
      <label>
        When
        <DateInput withTime value={at} onChange={(e) => setAt(e.target.value)} />
      </label>
      <label>
        To
        <input autoFocus value={counterpart} onChange={(e) => setCounterpart(e.target.value)} placeholder="Name or number" />
      </label>
      {channel === 'call' ? (
        <label>
          Minutes
          <input value={minutes} onChange={(e) => setMinutes(e.target.value)} size={5} inputMode="decimal" />
        </label>
      ) : (
        channel === 'email' && (
          <label>
            Subject
            <input value={subject} onChange={(e) => setSubject(e.target.value)} />
          </label>
        )
      )}
      <label className={tab.wide}>
        Note
        <input value={snippet} onChange={(e) => setSnippet(e.target.value)} placeholder="What it was about" />
      </label>
      <label>
        Tags
        <TagsField tags={tags} onTags={setTags} />
      </label>
      <button className={tab.primary} onClick={save} disabled={!counterpart.trim()}>
        Log it
      </button>
    </div>
  )
}

function Identity({ onDone }: { onDone: () => void }) {
  const { data } = useFetch('comms-identity', (signal) => unwrap(api.comms.identity.$get({}, { init: { signal } })))
  const [names, setNames] = useState('')
  const [emails, setEmails] = useState('')
  useEffect(() => {
    if (!data) return
    setNames(data.names.join(', '))
    setEmails(data.emails.join(', '))
  }, [data])
  const split = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean)
  const save = () => unwrap(api.comms.identity.$put({ json: { names: split(names), emails: split(emails) } })).then(onDone, (err: Error) => notify(err.message))
  return (
    <div className={`${tab.card} ${tab.form}`}>
      <label className={tab.wide}>
        Your name in WhatsApp exports (comma-separated)
        <input value={names} onChange={(e) => setNames(e.target.value)} placeholder="Ilya, IP" />
      </label>
      <label className={tab.wide}>
        Addresses you send email from
        <input value={emails} onChange={(e) => setEmails(e.target.value)} placeholder="me@example.com" />
      </label>
      <button className={tab.primary} onClick={save}>
        Save
      </button>
    </div>
  )
}
