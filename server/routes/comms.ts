import { Hono } from 'hono'
import { validator } from 'hono/validator'
import { CHANNELS, type Channel } from '../../shared/types.ts'
import { deleteMessage, importUpload, listMessages, listPeople, logMessage } from '../lib/comms/comms.ts'
import { deleteContact, listContacts, mergeContacts, renameContact, separateIdentity } from '../lib/comms/contacts.ts'
import { getIdentity, setIdentity } from '../lib/settings.ts'
import { bad, num, obj, optNum, optStr, optStrArr, str, taggedBody } from '../lib/validate.ts'

const MAX_UPLOAD = 4 * 1024 * 1024 * 1024
const DAY_MS = 86_400_000

const channel = (v: unknown): Channel | undefined => {
  if (v === undefined || v === '') return undefined
  if (!CHANNELS.includes(v as Channel)) bad(`channel is one of ${CHANNELS.join(', ')}`)
  return v as Channel
}

export const commsRoutes = new Hono()
  // The newest `limit` messages in [from, to) (epoch ms), and whether there are more; direction (out | in), channel,
  // q and with (one person) narrow it down.
  .get('/comms/messages', (c) => {
    const from = Number(c.req.query('from'))
    const to = Number(c.req.query('to'))
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) bad('from and to must be epoch ms, from < to')
    if (to - from > 3700 * DAY_MS) bad('range too long')
    const direction = c.req.query('direction')
    if (direction && direction !== 'out' && direction !== 'in') bad('direction is out or in')
    const limit = Math.min(5000, Math.max(1, Number(c.req.query('limit')) || 500))
    return c.json(listMessages({ from, to, direction: direction as 'out' | 'in' | undefined, channel: channel(c.req.query('channel')), q: c.req.query('q') || undefined, who: c.req.query('with') || undefined }, limit))
  })
  // Who was written to, called or heard from in [from, to), the most exchanged with first.
  .get('/comms/people', (c) => {
    const from = Number(c.req.query('from'))
    const to = Number(c.req.query('to'))
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) bad('from and to must be epoch ms, from < to')
    return c.json({ people: listPeople(from, to) })
  })
  .post(
    '/comms/messages',
    validator('json', (v): { channel: Channel; direction?: 'out' | 'in'; counterpart: string; subject?: string; snippet?: string; at: number; durationS?: number | null; tags?: string[]; area?: string | null } => {
      const o = obj(v)
      const direction = o.direction ?? 'out'
      if (direction !== 'out' && direction !== 'in') bad('direction is out or in')
      return {
        channel: channel(o.channel) ?? bad('channel is required'),
        direction: direction as 'out' | 'in',
        counterpart: str(o, 'counterpart').trim() || bad('Who was it to?'),
        subject: optStr(o, 'subject') ?? '',
        snippet: optStr(o, 'snippet') ?? '',
        at: num(o, 'at'),
        durationS: optNum(o, 'durationS') ?? null,
        ...taggedBody(o),
      }
    }),
    (c) => c.json(logMessage({ direction: 'out', subject: '', snippet: '', durationS: null, ...c.req.valid('json') })),
  )
  .delete('/comms/messages/:id', (c) => {
    deleteMessage(c.req.param('id'))
    return c.json({ ok: true })
  })
  .post(
    '/comms/import',
    validator('form', (v) => {
      const file = v.file
      if (!(file instanceof File)) bad('file is required')
      if (file.size > MAX_UPLOAD) bad('file too large')
      return { file }
    }),
    async (c) => {
      const { file } = c.req.valid('form')
      return c.json(await importUpload(file))
    },
  )
  // People: several counterparts (a name, a number, an address) that are one person, under one name.
  .get('/comms/contacts', (c) => c.json({ contacts: listContacts() }))
  // These counterparts are one person: they and whatever was merged with any of them become one contact.
  .post(
    '/comms/contacts',
    validator('json', (v) => {
      const o = obj(v)
      return { identities: optStrArr(o, 'identities') ?? bad('identities is required'), name: optStr(o, 'name') }
    }),
    (c) => {
      const b = c.req.valid('json')
      return c.json(mergeContacts(b.identities, b.name))
    },
  )
  .patch(
    '/comms/contacts/:id',
    validator('json', (v) => ({ name: str(obj(v), 'name') })),
    (c) => c.json(renameContact(c.req.param('id'), c.req.valid('json').name)),
  )
  // One counterpart out of the contact: on its own again.
  .post(
    '/comms/contacts/:id/separate',
    validator('json', (v) => ({ identity: str(obj(v), 'identity') })),
    (c) => c.json({ contact: separateIdentity(c.req.param('id'), c.req.valid('json').identity) }),
  )
  .delete('/comms/contacts/:id', (c) => {
    deleteContact(c.req.param('id'))
    return c.json({ ok: true })
  })
  // Your own WhatsApp names and email addresses, which tell outgoing messages from incoming ones.
  .get('/comms/identity', (c) => c.json(getIdentity()))
  .put(
    '/comms/identity',
    validator('json', (v): { names: string[]; emails: string[] } => {
      const o = obj(v)
      const clean = (a: string[] | undefined) => [...new Set((a ?? []).map((s) => s.trim()).filter(Boolean))]
      return { names: clean(optStrArr(o, 'names')), emails: clean(optStrArr(o, 'emails')).map((e) => e.toLowerCase()) }
    }),
    (c) => {
      setIdentity(c.req.valid('json'))
      return c.json(getIdentity())
    },
  )
