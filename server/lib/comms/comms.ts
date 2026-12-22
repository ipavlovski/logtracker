import { createHash } from 'node:crypto'
import { and, asc, desc, eq, gte, inArray, like, lt, notLike, or, sql } from 'drizzle-orm'
import { newId } from '../../../shared/id.ts'
import type { Channel, CommsImportResult, MessageDTO } from '../../../shared/types.ts'
import { db } from '../../db/client.ts'
import { messages } from '../../db/schema.ts'
import { getIdentity, getSetting, setSetting } from '../settings.ts'
import { noUndo } from '../undo.ts'
import type { Tagged } from '../../../shared/taxonomy.ts'
import { applyRulesToNew, dropItems, tagged, taggedOne, tagNew, untagged } from '../taxonomy.ts'
import { bad, notFound } from '../validate.ts'
import { runJob } from '../jobs/run.ts'
import type { ParsedMessage } from './parsers.ts'

// Communications: messages and calls imported from backups and exports, plus ones logged by hand.

type Row = typeof messages.$inferSelect
const toDTO = ({ importHash: _h, ...r }: Row & Tagged): MessageDTO => r

/** The address inside "Sam (+1 555-1234)", or the whole thing; phone numbers without their spacing. */
function addressOf(counterpart: string): string {
  const a = (/\(([^()]*)\)\s*$/.exec(counterpart)?.[1] ?? counterpart).trim().toLowerCase()
  return /^[+\d][\d\s\-().]*$/.test(a) ? a.replace(/[^+\d]/g, '') : a
}

const emails = (v: string) => [...v.matchAll(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g)].map((m) => m[0].toLowerCase()).sort()

type Keyed = Pick<Row, 'channel' | 'direction' | 'counterpart' | 'subject' | 'snippet' | 'at' | 'durationS'>

/**
 * What makes a message itself whichever backup it comes from: the channel, the time, the number or address (not the
 * contact's name, which changes when a contact is renamed) and what was said.
 */
export function messageKey(m: Keyed): string {
  if (m.channel === 'email') return `email|${m.direction}|${m.at}|${emails(m.counterpart).join(',') || m.counterpart}|${m.subject}`
  if (m.channel === 'call') return `call|${m.direction}|${m.at}|${addressOf(m.counterpart)}|${m.durationS ?? 0}`
  if (m.channel === 'sms') return `sms|${m.direction}|${m.at}|${addressOf(m.counterpart)}|${m.snippet}`
  return `${m.channel}|${m.direction}|${m.at}|${m.counterpart}|${m.snippet}`
}

/** A hash per message, in order: the nth with the same key gets its own (WhatsApp times are to the minute). */
export function messageHashes(list: Keyed[]): string[] {
  const seen = new Map<string, number>()
  return list.map((m) => {
    const key = messageKey(m)
    const n = (seen.get(key) ?? 0) + 1
    seen.set(key, n)
    return createHash('sha256').update(`v2|${key}|${n}`).digest('hex').slice(0, 32)
  })
}

/** Adds the messages not imported before. */
export function addMessages(list: ParsedMessage[]): CommsImportResult {
  const hashes = messageHashes(list)
  const have = new Set<string>()
  for (let i = 0; i < hashes.length; i += 500)
    for (const r of db.select({ h: messages.importHash }).from(messages).where(inArray(messages.importHash, hashes.slice(i, i + 500))).all()) have.add(r.h)
  let added = 0
  db.transaction(() => {
    list.forEach((m, i) => {
      if (have.has(hashes[i]!)) return
      have.add(hashes[i]!)
      db.insert(messages).values({ id: newId(), ...m, importHash: hashes[i]! }).run()
      added++
    })
  })
  if (added) applyRulesToNew('message')
  return { added, duplicates: list.length - added, errors: [] }
}

const HASH_VERSION = 2

/**
 * Once: gives the messages imported before their hashes as they are made now. The old ones took in the contact's name
 * and so re-imported a whole backup after a contact was renamed; texts and calls that are in twice for that reason
 * (same number, time and text under two names) are brought back to one, the one under the newer name.
 */
export function rehashMessages(): { rehashed: number; merged: number } {
  if (getSetting('comms.hash', 1) >= HASH_VERSION) return { rehashed: 0, merged: 0 }
  const rows = db.select().from(messages).where(notLike(messages.importHash, 'manual:%')).orderBy(asc(messages.at), sql`rowid`).all()
  // Under a newer name: the later row with the same key and other words for who it was.
  const lastByKey = new Map<string, Row>()
  const gone: string[] = []
  const kept: Row[] = []
  for (const r of rows) {
    const key = messageKey(r)
    const prev = lastByKey.get(key)
    if (prev && (r.channel === 'sms' || r.channel === 'call') && prev.counterpart !== r.counterpart) {
      gone.push(prev.id)
      kept.splice(kept.indexOf(prev), 1)
    }
    lastByKey.set(key, r)
    kept.push(r)
  }
  const hashes = messageHashes(kept)
  noUndo(() =>
    db.transaction(() => {
      for (let i = 0; i < gone.length; i += 500) db.delete(messages).where(inArray(messages.id, gone.slice(i, i + 500))).run()
      // Out of the way first: a new hash may be another row's old one.
      db.update(messages).set({ importHash: sql`'old:' || ${messages.id}` }).where(notLike(messages.importHash, 'manual:%')).run()
      kept.forEach((r, i) => db.update(messages).set({ importHash: hashes[i]! }).where(eq(messages.id, r.id)).run())
      setSetting('comms.hash', HASH_VERSION)
    }),
  )
  if (gone.length) dropItems('message', gone)
  return { rehashed: kept.length, merged: gone.length }
}

/** An uploaded backup or export, told apart by its name and contents; read in the jobs worker, added here. */
export async function importFile(name: string, data: Uint8Array): Promise<CommsImportResult> {
  const r = await runJob('parseComms', name, data, getIdentity())
  if ('refused' in r) bad(r.refused)
  return addMessages(r.messages)
}

export interface MessageQuery {
  from: number
  to: number
  direction?: 'out' | 'in'
  channel?: Channel
  q?: string
  /** One person only: the counterpart, exactly. */
  who?: string
}

/** The newest `limit` messages that match, and whether there are more. */
export function listMessages({ from, to, direction, channel, q, who }: MessageQuery, limit = 500): { messages: MessageDTO[]; more: boolean } {
  const text = q ? `%${q}%` : undefined
  const rows = db
    .select()
    .from(messages)
    .where(
      and(
        gte(messages.at, from),
        lt(messages.at, to),
        direction ? eq(messages.direction, direction) : undefined,
        channel ? eq(messages.channel, channel) : undefined,
        who ? eq(messages.counterpart, who) : undefined,
        text ? or(like(messages.counterpart, text), like(messages.subject, text), like(messages.snippet, text)) : undefined,
      ),
    )
    .orderBy(desc(messages.at))
    .limit(limit + 1)
    .all()
  return { messages: tagged('message', rows.slice(0, limit)).map(toDTO), more: rows.length > limit }
}

export interface Person {
  counterpart: string
  out: number
  in: number
  /** When the last one was (epoch ms). */
  last: number
}

/** Who was written to, called or heard from in [from, to): the most exchanged with first. */
export function listPeople(from: number, to: number, limit = 200): Person[] {
  return db.all<Person>(
    sql`SELECT counterpart, sum(direction = 'out') AS "out", sum(direction = 'in') AS "in", max(at) AS last
        FROM messages WHERE at >= ${from} AND at < ${to} AND counterpart <> '' GROUP BY counterpart ORDER BY count(*) DESC, last DESC LIMIT ${limit}`,
  )
}

/** A message or call logged by hand. */
export function logMessage(m: ParsedMessage & Partial<Tagged>): MessageDTO {
  const [cols, tags] = untagged(m)
  const row = { id: newId(), ...cols, importHash: `manual:${newId()}` }
  db.insert(messages).values(row).run()
  tagNew('message', row.id, tags)
  return toDTO(taggedOne('message', row))
}

export function deleteMessage(id: string) {
  db.select({ id: messages.id }).from(messages).where(eq(messages.id, id)).get() ?? notFound('message')
  db.delete(messages).where(eq(messages.id, id)).run()
  dropItems('message', [id])
}
