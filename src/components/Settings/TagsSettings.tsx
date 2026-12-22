import { useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { normalizeTag } from '../../../shared/logs/tags.ts'
import { ITEM_KINDS, KIND_LABELS, RULE_FIELDS, type ItemKind } from '../../../shared/taxonomy.ts'
import { api, unwrap } from '../../api.ts'
import { useFetch } from '../../hooks/useFetch.ts'
import { api as logs } from '../../logs/api.ts'
import { categoryLabel, useCategories } from '../../logs/state/categories.ts'
import { useAllTags } from '../../logs/state/tags.ts'
import { emitChange, useRevision } from '../../state/bus.ts'
import { useTagChoices, useTagColor } from '../../state/taxonomy.ts'
import { inform, notify } from '../../state/ui.ts'
import { TagSelect } from '../Taxonomy/Taxonomy.tsx'
import styles from './Settings.module.css'

// Settings → Tags, categories and rules. Tags and categories are one list for the whole app: an entry in Logs, a
// task, an event, a transaction, a visit… carry the same ones. Here: their colours, hiding, renaming, merging and
// deleting them, and the rules that tag what comes in.

const fail = (err: Error) => notify(err.message)
const done = () => emitChange()

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={styles.group}>
      <h3>{title}</h3>
      {children}
    </section>
  )
}

export function TagsGroups() {
  return (
    <>
      <TagsGroup />
      <CategoriesGroup />
      <RulesGroup />
    </>
  )
}

function TagsGroup() {
  const all = useAllTags()
  const color = useTagColor()
  const [name, setName] = useState('')
  const [q, setQ] = useState('')
  const [showHidden, setShowHidden] = useState(false)
  const shown = useMemo(() => all.filter((t) => (showHidden || !t.hidden) && (!q.trim() || t.path.includes(q.trim().toLowerCase()))), [all, q, showHidden])
  const patch = (tag: string, json: { color?: string | null; hidden?: boolean; pinned?: boolean }) => unwrap(api.taxonomy.tags.$patch({ json: { tag, ...json } })).then(done, fail)
  const add = () => {
    if (!normalizeTag(name)) return
    unwrap(api.taxonomy.tags.$post({ json: { tag: name } })).then(() => (setName(''), done()), fail)
  }
  // Renaming onto a tag that exists merges into it.
  const rename = (from: string, raw: string) => {
    const to = normalizeTag(raw)
    if (!to || to === from) return
    const merging = all.some((t) => t.path === to)
    unwrap(logs.tags.rename.$post({ json: { from, to } })).then(() => {
      done()
      if (merging) inform(`${from} merged into ${to}`)
    }, fail)
  }
  const del = (tag: string) => unwrap(logs.tags.delete.$post({ json: { tag } })).then(done, fail)
  const uses = (t: (typeof all)[number]) => [t.active + t.archived && `${t.active + t.archived} in Logs`, t.items && `${t.items} elsewhere`].filter(Boolean).join(' · ') || 'unused'

  return (
    <Group title="Tags">
      <p className={styles.note}>
        One list for the whole app: entries in Logs, tasks, checklists, events, transactions, messages, visits, videos, AI chats, trips and computer time carry the same tags. A tag is a path (project/house); what is under it follows its colour unless it has its own. Renaming a tag
        onto another merges them. Deleting one untags everything that carried it (Ctrl+Z brings it back).
      </p>
      <div className={styles.row}>
        <input className={styles.projectTitle} value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Find among ${all.length} tags…`} aria-label="Find a tag" />
        <span className={styles.projectTools}>{all.some((t) => t.hidden) && <button onClick={() => setShowHidden((v) => !v)}>{showHidden ? 'Hide hidden' : 'Show hidden'}</button>}</span>
      </div>
      <div className={styles.tagList}>
        {shown.map((t) => (
          <div key={t.path} className={`${styles.row} ${styles.project} ${t.hidden ? styles.archived : ''}`}>
            <input type="color" value={/^#/.test(color(t.path)) ? color(t.path) : '#888888'} onChange={(e) => void patch(t.path, { color: e.target.value })} aria-label={`${t.path} colour`} style={{ '--c': color(t.path) } as CSSProperties} title={t.color ? 'Its own colour' : 'Its colour comes from the tag above it, or the theme: pick one to give it its own'} />
            <input
              className={styles.projectTitle}
              defaultValue={t.path}
              key={t.path}
              onBlur={(e) => rename(t.path, e.target.value)}
              onKeyDown={(e) => (e.key === 'Enter' ? e.currentTarget.blur() : e.key === 'Escape' && ((e.currentTarget.value = t.path), e.currentTarget.blur()))}
              aria-label="Tag"
              spellCheck={false}
            />
            <span className={styles.hint}>{uses(t)}</span>
            <span className={styles.projectTools}>
              {t.color && (
                <button onClick={() => void patch(t.path, { color: null })} title="Back to the colour of the tag above it, or the theme's">
                  No colour
                </button>
              )}
              <button onClick={() => void patch(t.path, { hidden: !t.hidden })} title={t.hidden ? 'Offer it in pickers again' : 'Leave it out of pickers (a finished project); what carries it keeps it'}>
                {t.hidden ? 'Unhide' : 'Hide'}
              </button>
              <button onClick={() => void del(t.path)}>Delete</button>
            </span>
          </div>
        ))}
        {!shown.length && <p className={styles.note}>{all.length ? 'No tag matches.' : 'No tags yet: type one on anything, or add one here.'}</p>}
      </div>
      <div className={styles.row}>
        <input className={styles.projectTitle} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} placeholder="New tag, e.g. project/house" aria-label="New tag" spellCheck={false} />
        <span className={styles.projectTools}>
          <button onClick={add} disabled={!normalizeTag(name)}>
            Add
          </button>
        </span>
      </div>
    </Group>
  )
}

function CategoriesGroup() {
  const list = useCategories()
  const [name, setName] = useState('')
  const add = () => name.trim() && unwrap(logs.categories.$post({ json: { name } })).then(() => (setName(''), done()), fail)
  const rename = (from: string, to: string) => to.trim() && to.trim().toLowerCase() !== from && unwrap(logs.categories.rename.$post({ json: { from, to } })).then(done, fail)
  const move = (i: number, by: -1 | 1) => {
    const names = list.map((c) => c.name)
    const j = i + by
    if (j < 0 || j >= names.length) return
    ;[names[i], names[j]] = [names[j]!, names[i]!]
    unwrap(logs.categories.order.$post({ json: { names } })).then(done, fail)
  }
  return (
    <Group title="Categories">
      <p className={styles.note}>A short list of broad areas. An entry, and any row of the other tabs, is filed under one at most; tags say the rest. Deleting a category leaves what was under it uncategorized.</p>
      {list.map((c, i) => (
        <div key={c.name} className={`${styles.row} ${styles.project}`}>
          <input
            type="color"
            value={c.color ?? '#888888'}
            onChange={(e) => void unwrap(api.taxonomy.categories.$patch({ json: { name: c.name, color: e.target.value } })).then(done, fail)}
            aria-label={`${c.name} colour`}
            style={{ '--c': c.color ?? `var(--cat-${c.name}, var(--text-faint))` } as CSSProperties}
          />
          <input className={styles.projectTitle} defaultValue={c.name} key={c.name} onBlur={(e) => void rename(c.name, e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} aria-label="Category" spellCheck={false} />
          <span className={styles.hint}>{[c.active + c.archived && `${c.active + c.archived} in Logs`, c.items && `${c.items} elsewhere`].filter(Boolean).join(' · ') || 'unused'}</span>
          <span className={styles.projectTools}>
            <button onClick={() => move(i, -1)} disabled={i === 0} title="Move up" aria-label={`Move ${categoryLabel(c.name)} up`}>
              ↑
            </button>
            <button onClick={() => move(i, 1)} disabled={i === list.length - 1} title="Move down" aria-label={`Move ${categoryLabel(c.name)} down`}>
              ↓
            </button>
            <button onClick={() => void unwrap(logs.categories.delete.$post({ json: { name: c.name } })).then(done, fail)}>Delete</button>
          </span>
        </div>
      ))}
      <div className={styles.row}>
        <input className={styles.projectTitle} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void add()} placeholder="New category" aria-label="New category" spellCheck={false} />
        <span className={styles.projectTools}>
          <button onClick={() => void add()} disabled={!name.trim()}>
            Add
          </button>
        </span>
      </div>
    </Group>
  )
}

const RULE_KINDS = ITEM_KINDS.filter((k) => RULE_FIELDS[k])

function RulesGroup() {
  const rev = useRevision()
  const rules = useFetch(`tag-rules|${rev}`, (signal) => unwrap(api.taxonomy.rules.$get({}, { init: { signal } })))
  const choices = useTagChoices()
  const [kind, setKind] = useState<ItemKind>('web')
  const fields = RULE_FIELDS[kind]!
  const [field, setField] = useState('url')
  const [pattern, setPattern] = useState('')
  const [tag, setTag] = useState('')
  const [newTag, setNewTag] = useState('')
  const target = normalizeTag(newTag) || tag
  const pickKind = (k: ItemKind) => {
    setKind(k)
    setField(Object.keys(RULE_FIELDS[k]!)[0]!)
  }
  const add = () =>
    unwrap(api.taxonomy.rules.$post({ json: { kind, field, pattern, tag: target } })).then((r) => {
      setPattern('')
      setNewTag('')
      inform(`Rule added: ${r.tagged} tagged`)
      done()
    }, fail)
  return (
    <Group title="Rules">
      <p className={styles.note}>Tag what comes in without doing it by hand: a visit whose address contains github.com, a payee, a YouTube channel, who a message is with. A rule is applied to what is already there when it is added, and to everything imported or scanned after.</p>
      {(rules.data?.rules ?? []).map((r) => (
        <div key={r.id} className={styles.row}>
          <span className={styles.ruleText}>
            {KIND_LABELS[r.kind]}: {RULE_FIELDS[r.kind]?.[r.field]?.toLowerCase() ?? r.field} contains <b>{r.pattern}</b> → <b>{r.tag}</b>
          </span>
          <span className={styles.projectTools}>
            <button onClick={() => void unwrap(api.taxonomy.rules[':id'].$delete({ param: { id: String(r.id) } })).then(done, fail)} title="Remove the rule; what it tagged stays tagged">
              Delete
            </button>
          </span>
        </div>
      ))}
      <div className={`${styles.row} ${styles.ruleForm}`}>
        <select className={styles.select} value={kind} onChange={(e) => pickKind(e.target.value as ItemKind)} aria-label="What the rule looks at">
          {RULE_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_LABELS[k]}
            </option>
          ))}
        </select>
        <select className={styles.select} value={field} onChange={(e) => setField(e.target.value)} aria-label="Field">
          {Object.entries(fields).map(([f, label]) => (
            <option key={f} value={f}>
              {label} contains
            </option>
          ))}
        </select>
        <input className={styles.code} value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="github.com" aria-label="Text to look for" spellCheck={false} />
        <TagSelect value={tag} onChange={(t) => (setTag(t), setNewTag(''))} choices={choices} none="Tag…" />
        <input className={styles.code} value={newTag} onChange={(e) => setNewTag(e.target.value)} placeholder="or a new tag" aria-label="A new tag" spellCheck={false} />
        <span className={styles.projectTools}>
          <button onClick={add} disabled={!pattern.trim() || !target}>
            Add
          </button>
          {(rules.data?.rules.length ?? 0) > 0 && (
            <button onClick={() => void unwrap(api.taxonomy.rules.apply.$post()).then((r) => (inform(`${r.tagged} newly tagged`), done()), fail)} title="Apply every rule to everything again">
              Apply all
            </button>
          )}
        </span>
      </div>
    </Group>
  )
}
