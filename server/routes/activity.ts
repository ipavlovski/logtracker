import { Hono } from 'hono'
import { db } from '../db/client.ts'
import { validator } from 'hono/validator'
import { BIN_MS } from '../../shared/activity.ts'
import { normalizeTag } from '../../shared/logs/tags.ts'
import { addManual, removeManual, spansBetween } from '../lib/activity.ts'
import { changeItems } from '../lib/taxonomy.ts'
import { bad, notFound, num, obj, optStrOrNull } from '../lib/validate.ts'

const DAY_MS = 86_400_000

export const activityRoutes = new Hono()
  // Input and tracked spans in [from, to) (epoch ms). The client picks the range, so days follow its time zone.
  .get('/activity/spans', (c) => {
    const from = Number(c.req.query('from'))
    const to = Number(c.req.query('to'))
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) bad('from and to must be epoch ms, from < to')
    if (to - from > 400 * DAY_MS) bad('range too long')
    return c.json(spansBetween(db, from, to))
  })
  // Time away from the computer (a meeting, a site visit), put in by hand and, if said, tagged: [from, to) epoch ms.
  .post(
    '/activity/manual',
    validator('json', (v) => {
      const o = obj(v)
      const b = { from: num(o, 'from'), to: num(o, 'to'), tag: optStrOrNull(o, 'tag') ? normalizeTag(optStrOrNull(o, 'tag')!) : null }
      if (!(b.from < b.to)) bad('It ends after it starts')
      if (b.to - b.from > DAY_MS) bad('A day at most')
      if (b.to > Date.now() + DAY_MS) bad('That is in the future')
      return b
    }),
    (c) => {
      const b = c.req.valid('json')
      const id = addManual(db, b.from, b.to)
      if (b.tag) {
        const slots: number[] = []
        for (let at = Math.floor(b.from / BIN_MS) * BIN_MS; at < b.to; at += BIN_MS) slots.push(at)
        changeItems({ kind: 'activity', ids: slots, set: [b.tag] })
      }
      return c.json({ id }, 201)
    },
  )
  .delete('/activity/manual/:id', (c) => {
    if (!removeManual(db, Number(c.req.param('id')))) notFound('that time')
    return c.json({ ok: true })
  })
