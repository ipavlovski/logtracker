import { Hono } from 'hono'
import { validator } from 'hono/validator'
import { BIN_MS } from '../../shared/activity.ts'
import { normalizeTag } from '../../shared/logs/tags.ts'
import { ITEM_KINDS, type ItemKind, type TagChange } from '../../shared/taxonomy.ts'
import { isHexColor } from '../../shared/themes.ts'
import { addRule, applyAllRules, changeItems, createTag, deleteRule, itemsWithTag, listRules, setCategoryColor, slotTagsBetween, updateTag } from '../lib/taxonomy.ts'
import { bad, defined, num, obj, optBool, optStrArr, optStrOrNull, str, type Obj } from '../lib/validate.ts'

// Tags and categories on what the tabs hold (server/lib/taxonomy.ts). The tags themselves are listed, renamed, merged
// and deleted by the Logs' routes (/api/logs/tags…), which carry to everything tagged here.

const DAY_MS = 86_400_000
const MAX_IDS = 10_000

function kind(o: Obj): ItemKind {
  if (!ITEM_KINDS.includes(o.kind as ItemKind)) bad(`kind is one of ${ITEM_KINDS.join(', ')}`)
  return o.kind as ItemKind
}

function ids(o: Obj): (string | number)[] {
  const v = o.ids
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' && typeof x !== 'number')) bad('ids must be an array of ids')
  if (v.length > MAX_IDS) bad('too many ids')
  return v as (string | number)[]
}

function color(o: Obj): string | null | undefined {
  const c = optStrOrNull(o, 'color')
  if (c != null && !isHexColor(c)) bad('color is #rrggbb')
  return c
}

function range(from: number, to: number, maxDays: number) {
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) bad('from and to must be epoch ms, from < to')
  if (to - from > maxDays * DAY_MS) bad('range too long')
}

const tagPath = (raw: string) => normalizeTag(raw) || bad('not a valid tag')

export const taxonomyRoutes = new Hono()
  // Sets, adds or removes tags on items of one kind, and files them under a category.
  .put(
    '/taxonomy/items',
    validator('json', (v): TagChange => {
      const o = obj(v)
      return defined({ kind: kind(o), ids: ids(o), set: optStrArr(o, 'set'), add: optStrArr(o, 'add'), remove: optStrArr(o, 'remove'), area: optStrOrNull(o, 'area') })
    }),
    (c) => {
      const changed = changeItems(c.req.valid('json'))
      return c.json({ changed })
    },
  )
  // What the tabs hold under a tag (the Logs' tags pane lists it under the entries).
  .get('/taxonomy/items', (c) => c.json(itemsWithTag(tagPath(c.req.query('tag') ?? ''), c.req.query('sub') !== '0')))
  // A tag that stays though nothing carries it yet.
  .post(
    '/taxonomy/tags',
    validator('json', (v): { tag: string; color?: string | null } => {
      const o = obj(v)
      return defined({ tag: str(o, 'tag'), color: color(o) })
    }),
    (c) => {
      const b = c.req.valid('json')
      const tag = createTag(b.tag, b.color ?? null)
      return c.json({ tag })
    },
  )
  // Its colour, whether pickers leave it out, whether it stays when unused.
  .patch(
    '/taxonomy/tags',
    validator('json', (v): { tag: string; color?: string | null; hidden?: boolean; pinned?: boolean } => {
      const o = obj(v)
      return defined({ tag: tagPath(str(o, 'tag')), color: color(o), hidden: optBool(o, 'hidden'), pinned: optBool(o, 'pinned') })
    }),
    (c) => {
      const { tag, ...patch } = c.req.valid('json')
      updateTag(tag, patch)
      return c.json({ ok: true })
    },
  )
  .patch(
    '/taxonomy/categories',
    validator('json', (v) => {
      const o = obj(v)
      return { name: str(o, 'name'), color: color(o) ?? null }
    }),
    (c) => {
      const b = c.req.valid('json')
      setCategoryColor(b.name, b.color)
      return c.json({ ok: true })
    },
  )
  // ── rules ──
  .get('/taxonomy/rules', (c) => c.json({ rules: listRules() }))
  .post(
    '/taxonomy/rules',
    validator('json', (v) => {
      const o = obj(v)
      return { kind: kind(o), field: str(o, 'field'), pattern: str(o, 'pattern'), tag: str(o, 'tag') }
    }),
    (c) => {
      const made = addRule(c.req.valid('json'))
      return c.json(made)
    },
  )
  .post('/taxonomy/rules/apply', (c) => {
    const tagged = applyAllRules()
    return c.json({ tagged })
  })
  .delete('/taxonomy/rules/:id', (c) => {
    deleteRule(Number(c.req.param('id')))
    return c.json({ ok: true })
  })
  // Computer activity per 5-minute slot: the slots tagged in [from, to) (epoch ms)…
  .get('/taxonomy/activity', (c) => {
    const from = Number(c.req.query('from'))
    const to = Number(c.req.query('to'))
    range(from, to, 400)
    return c.json({ slots: slotTagsBetween(from, to) })
  })
  // …and tagging every slot [from, to) touches (null untags them). A slot has one tag.
  .put(
    '/taxonomy/activity',
    validator('json', (v) => {
      const o = obj(v)
      const b = { from: num(o, 'from'), to: num(o, 'to'), tag: o.tag === null ? null : tagPath(str(o, 'tag')) }
      range(b.from, b.to, 2)
      return b
    }),
    (c) => {
      const b = c.req.valid('json')
      const first = Math.floor(b.from / BIN_MS) * BIN_MS
      const end = Math.ceil(b.to / BIN_MS) * BIN_MS
      const slots: number[] = []
      for (let at = first; at < end; at += BIN_MS) slots.push(at)
      changeItems({ kind: 'activity', ids: slots, set: b.tag ? [b.tag] : [] })
      return c.json({ slots: slots.length })
    },
  )
